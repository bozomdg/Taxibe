import * as THREE from 'three';
import {
  canvasMaterial,
  matAwning,
  matBrick,
  matConcrete,
  matGlass,
  matIron,
  matLambrequin,
  matPlain,
  matRoofTile,
  matShopSign,
  matShutter,
  matStone,
  matStucco,
  matVertexColor,
  matWood,
  mulberry32,
  PartBuilder,
  sharedGeo,
  SHOP_SIGNS,
  staggerLitWindows,
  worldUV
} from './pbrMaterials';

/**
 * Architecture tananarivienne modulaire :
 * - Trano Gasy : soubassement en pierre, briques, corniches, chaînages d'angle, varangues
 *   en bois (poteaux tournés, balustres, lambrequins), fenêtres à volets persiennés,
 *   toits à 2 ou 4 pans en tuiles avec débords, chevrons apparents, faîtière, cheminée.
 * - Immeubles commerçants coloniaux : devantures vitrées, rideaux métalliques, auvents
 *   rayés, enseignes peintes, étals, balcons en fer forgé, climatiseurs, citernes.
 * Chaque archétype = géométries fusionnées par matériau, instanciées par tronçons de route.
 */

export type Slots = Map<string, THREE.BufferGeometry>;

export interface Archetype {
  key: string;
  slots: Slots;
  /** Demi-profondeur (m) du côté façade : la façade est orientée +Z local. */
  halfDepth: number;
  halfWidth: number;
}

export interface Placement {
  x: number;
  y: number;
  z: number;
  /** rotation Y monde (la façade locale +Z est tournée selon ce cap) */
  yaw: number;
  scale?: number;
  /** teinte par slot (ex. { stucco: 0xd9a55b, awning: 0xc0392b }) */
  tints?: Record<string, number>;
}

const FLOOR_H = 3.0;
const PLINTH_H = 0.8;

const matLouver = () =>
  canvasMaterial('louver', 64, 128, (c, rand) => {
    c.fillStyle = '#3e2616';
    c.fillRect(0, 0, 64, 128);
    for (let y = 4; y < 124; y += 7) {
      const g = c.createLinearGradient(0, y, 0, y + 6);
      g.addColorStop(0, '#6b4429');
      g.addColorStop(1, '#2a180d');
      c.fillStyle = g;
      c.fillRect(5, y, 54, 6);
    }
    c.strokeStyle = '#2a180d';
    c.lineWidth = 5;
    c.strokeRect(2.5, 2.5, 59, 123);
    for (let i = 0; i < 160; i++) {
      c.fillStyle = rand() < 0.5 ? 'rgba(150,120,90,0.15)' : 'rgba(10,5,2,0.2)';
      c.fillRect(rand() * 64, rand() * 128, 2, 1);
    }
  }, { roughness: 0.8 });

/** Tôle ondulée rouillée (teinte par instance). */
const matTole = () =>
  canvasMaterial('tole', 128, 128, (c, rand) => {
    for (let x = 0; x < 128; x += 16) {
      const g = c.createLinearGradient(x, 0, x + 16, 0);
      g.addColorStop(0, '#9a9c9c');
      g.addColorStop(0.5, '#e4e5e2');
      g.addColorStop(1, '#8e9090');
      c.fillStyle = g;
      c.fillRect(x, 0, 16, 128);
    }
    for (let i = 0; i < 90; i++) {
      c.fillStyle = `rgba(150,72,34,${0.12 + rand() * 0.35})`;
      c.fillRect(rand() * 128, rand() * 128, 2 + rand() * 7, 3 + rand() * 22);
    }
  }, { roughness: 0.55, metalness: 0.35 });

/** Matériau associé à chaque slot de géométrie. */
export function slotMaterial(slot: string): THREE.Material {
  if (slot.startsWith('sign:')) return matShopSign(Number(slot.slice(5)));
  switch (slot) {
    case 'brick':
      return matBrick();
    case 'stone':
      return matStone();
    case 'roof':
      return matRoofTile();
    case 'wood':
      return matWood();
    case 'louver':
      return matLouver();
    case 'glass':
      return matGlass(false);
    case 'glassLit':
      return matGlass(true);
    case 'lambrequin':
      return matLambrequin();
    case 'trim':
      return matStucco('#e7dfcd');
    case 'stucco':
      return matStucco('#efe6d2');
    case 'iron':
      return matIron();
    case 'shutter':
      return matShutter();
    case 'awning':
      return matAwning();
    case 'concrete':
      return matConcrete();
    case 'tole':
      return matTole();
    default:
      return matVertexColor();
  }
}

const SHADOW_SLOTS = new Set(['brick', 'stone', 'roof', 'stucco', 'wood', 'concrete', 'tole']);

// Ombre de contact au pied des murs, faite dans le shader : un mur est une boîte sans sommets
// intermédiaires. position.y d'un archétype = hauteur au-dessus du sol.
// shortcut: rien sous les débords de toit, ajouter la hauteur de corniche par archétype si besoin.
const WALL_SLOTS = new Set(['brick', 'stone', 'stucco', 'trim', 'wood', 'concrete', 'tole', 'shutter']);
const wallMats = new Map<string, THREE.Material>();

function groundShade<T extends THREE.Material>(m: T): T {
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vArchY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvArchY = position.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vArchY;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(0.36, 1.0, smoothstep(0.0, 1.8, vArchY));');
  };
  m.customProgramCacheKey = () => 'groundShade';
  return m;
}

/** Matériau d'un slot d'archétype posé au sol (copie assombrie en pied pour les parois). */
export function archetypeMaterial(slot: string): THREE.Material {
  if (!WALL_SLOTS.has(slot)) return slotMaterial(slot);
  let m = wallMats.get(slot);
  if (!m) wallMats.set(slot, (m = groundShade(slotMaterial(slot).clone())));
  return m;
}

// ---------------------------------------------------------------------------
// Primitives géométriques
// ---------------------------------------------------------------------------

/** Polygone convexe plan avec UV alignées sur la 1re arête (rangs de tuiles parallèles à l'égout). */
function polyGeo(pts: THREE.Vector3[], tile: number): THREE.BufferGeometry {
  const e1 = pts[1].clone().sub(pts[0]).normalize();
  const n = pts[1].clone().sub(pts[0]).cross(pts[2].clone().sub(pts[0])).normalize();
  const e2 = n.clone().cross(e1);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const push = (p: THREE.Vector3) => {
    pos.push(p.x, p.y, p.z);
    nor.push(n.x, n.y, n.z);
    const d = p.clone().sub(pts[0]);
    uv.push(d.dot(e1) / tile, d.dot(e2) / tile);
  };
  for (let i = 1; i < pts.length - 1; i++) {
    push(pts[0]);
    push(pts[i]);
    push(pts[i + 1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const unitBox = () => sharedGeo('arch:box', () => new THREE.BoxGeometry(1, 1, 1));
const unitPlane = () => sharedGeo('arch:plane', () => new THREE.PlaneGeometry(1, 1));

function box(pb: PartBuilder, slot: string, sx: number, sy: number, sz: number, x: number, y: number, z: number, rotY = 0, tile?: number, color?: number) {
  pb.add(slot, unitBox(), [x, y, z], [0, rotY, 0], [sx, sy, sz], { uvTile: tile, color });
}

/** Poteau tourné de varangue (profil de tour à bois). */
const turnedPost = (h: number) =>
  sharedGeo(`turnedPost:${h.toFixed(2)}`, () => {
    const prof: [number, number][] = [
      [0.12, 0], [0.12, 0.35], [0.08, 0.4], [0.065, 0.55], [0.075, h * 0.5], [0.06, h * 0.52],
      [0.065, h - 0.55], [0.085, h - 0.45], [0.06, h - 0.35], [0.1, h - 0.2], [0.1, h]
    ];
    return new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 8);
  });

/**
 * Toit à 2 pans (pignon) ou 4 pans (croupe) avec débord, sous-face en bois,
 * faîtière en tuiles canal, planches de rive, chevrons apparents et lambrequins.
 */
function addRoof(pb: PartBuilder, wallW: number, wallD: number, wallTop: number, hip: boolean, detailed: boolean, zCenter = 0) {
  const o = 0.55;
  const W = wallW + o * 2;
  const D = wallD + o * 2;
  const hw = W / 2;
  const hd = D / 2;
  const rise = wallD * 0.46;
  const slope = rise / (wallD / 2);
  const e = wallTop - o * slope;
  const ry = wallTop + rise;
  const r = hip ? Math.max(0.3, hw - hd) : hw;
  const z = zCenter;
  const faces: THREE.Vector3[][] = [
    [V(-hw, e, z + hd), V(hw, e, z + hd), V(r, ry, z), V(-r, ry, z)],
    [V(hw, e, z - hd), V(-hw, e, z - hd), V(-r, ry, z), V(r, ry, z)]
  ];
  if (hip) {
    faces.push([V(hw, e, z + hd), V(hw, e, z - hd), V(r, ry, z)]);
    faces.push([V(-hw, e, z - hd), V(-hw, e, z + hd), V(-r, ry, z)]);
  }
  for (const f of faces) {
    pb.addMatrix('roof', polyGeo(f, 1), new THREE.Matrix4());
    if (detailed) {
      // sous-face en voliges de bois (visible depuis la rue)
      const under = f.map((p) => p.clone().setY(p.y - 0.07)).reverse();
      pb.addMatrix('wood', polyGeo(under, 1), new THREE.Matrix4());
    }
  }
  if (!hip) {
    // pignons en brique sous les deux pans
    for (const s of [-1, 1]) {
      const xw = (s * wallW) / 2;
      const tri = [V(xw, wallTop, z - wallD / 2), V(xw, wallTop, z + wallD / 2), V(xw, ry - 0.02, z)];
      pb.addMatrix('brick', worldUV(polyGeo(s > 0 ? tri.reverse() : tri, 1.6), 1.6), new THREE.Matrix4());
    }
  }
  if (!detailed) return { ridgeY: ry, eaveY: e };
  // faîtière
  pb.add('roof', sharedGeo('ridgeCyl', () => new THREE.CylinderGeometry(0.1, 0.1, 1, 6)), [0, ry + 0.03, z], [0, 0, Math.PI / 2], [1, r * 2 + 0.2, 1]);
  // planches de rive + lambrequins festonnés + chevrons apparents
  for (const s of [-1, 1]) {
    box(pb, 'wood', W, 0.16, 0.04, 0, e - 0.06, z + s * hd, 0, 1);
    pb.add('lambrequin', unitPlane(), [0, e - 0.3, z + s * (hd - 0.02)], [0, s > 0 ? 0 : Math.PI, 0], [W, 0.32, 1]);
    for (let x = -wallW / 2; x <= wallW / 2 + 0.01; x += 0.55) {
      pb.add('wood', unitBox(), [x, wallTop - (o * slope) / 2 - 0.08, z + s * (wallD / 2 + o / 2)], [s * Math.atan(slope), 0, 0], [0.06, 0.1, o + 0.1], { uvTile: 1 });
    }
  }
  return { ridgeY: ry, eaveY: e };
}

/** Fenêtre : vitre, encadrement en bois, petits bois, appui et linteau, volets persiennés. */
function addWindow(pb: PartBuilder, x: number, y: number, zf: number, w: number, h: number, lit: boolean, shutterOpen: number, facing = 0) {
  const m = new THREE.Matrix4().makeRotationY(facing);
  const p = (lx: number, ly: number, lz: number) => new THREE.Vector3(lx, ly, lz).applyMatrix4(m);
  const add = (slot: string, sx: number, sy: number, sz: number, lx: number, ly: number, lz: number, rotY = 0) => {
    const q = p(lx, ly, lz);
    pb.add(slot, unitBox(), [q.x, q.y, q.z], [0, facing + rotY, 0], [sx, sy, sz], { uvTile: slot === 'trim' ? 2.5 : 1 });
  };
  const g = p(x, y, zf + 0.012);
  pb.add(lit ? 'glassLit' : 'glass', unitPlane(), [g.x, g.y, g.z], [0, facing, 0], [w, h, 1]);
  const t = 0.07;
  add('wood', w + t * 2, t, 0.08, x, y + h / 2 + t / 2, zf + 0.03);
  add('wood', w + t * 2, t, 0.08, x, y - h / 2 - t / 2, zf + 0.03);
  add('wood', t, h, 0.08, x - w / 2 - t / 2, y, zf + 0.03);
  add('wood', t, h, 0.08, x + w / 2 + t / 2, y, zf + 0.03);
  add('wood', 0.035, h, 0.03, x, y, zf + 0.03);
  add('wood', w, 0.035, 0.03, x, y + h * 0.18, zf + 0.03);
  add('trim', w + 0.3, 0.07, 0.16, x, y - h / 2 - t - 0.035, zf + 0.06);
  add('trim', w + 0.24, 0.14, 0.07, x, y + h / 2 + t + 0.07, zf + 0.03);
  // volets articulés sur le tableau : 0 = fermés, ~0.2 = entrebâillés, 1 = rabattus contre le mur
  for (const s of [-1, 1]) {
    const th = Math.PI * shutterOpen;
    const hx = x + s * (w / 2 + t);
    const c = p(hx - s * (w / 4) * Math.cos(th), y, zf + 0.05 + (w / 4) * Math.sin(th));
    pb.add('louver', unitBox(), [c.x, c.y, c.z], [0, facing + s * th, 0], [w / 2, h + 0.04, 0.035]);
  }
}

// ---------------------------------------------------------------------------
// TRANO GASY (maison traditionnelle tananarivienne)
// ---------------------------------------------------------------------------
interface TranoSpec {
  w: number;
  d: number;
  floors: number;
  hip: boolean;
  varangue: boolean;
  chimney: boolean;
  seed: number;
}

const TRANO_SPECS: TranoSpec[] = [
  { w: 8.2, d: 7.4, floors: 2, hip: false, varangue: true, chimney: true, seed: 1 },
  { w: 7.2, d: 8.0, floors: 3, hip: true, varangue: true, chimney: false, seed: 2 },
  { w: 6.4, d: 6.6, floors: 2, hip: false, varangue: false, chimney: true, seed: 3 },
  { w: 9.0, d: 7.6, floors: 3, hip: true, varangue: true, chimney: true, seed: 4 }
];
export const TRANO_COUNT = TRANO_SPECS.length;

const archCache = new Map<string, Archetype>();

export function tranoGasyArchetype(idx: number, far = false): Archetype {
  const spec = TRANO_SPECS[((idx % TRANO_COUNT) + TRANO_COUNT) % TRANO_COUNT];
  const key = `trano:${spec.seed}:${far}`;
  const cached = archCache.get(key);
  if (cached) return cached;

  const rand = mulberry32(spec.seed * 101);
  const pb = new PartBuilder();
  const { w, d, floors } = spec;
  const vd = spec.varangue ? 1.75 : 0;
  const dw = d - vd;
  const zc = -vd / 2;
  const zf = zc + dw / 2;
  const H = floors * FLOOR_H;
  const wallTop = PLINTH_H + H;

  // soubassement en pierre de taille + terrasse de varangue
  box(pb, 'stone', w + 0.24, PLINTH_H, dw + 0.24, 0, PLINTH_H / 2, zc, 0, 2);
  if (spec.varangue) box(pb, 'stone', w + 0.24, PLINTH_H - 0.12, vd, 0, (PLINTH_H - 0.12) / 2, d / 2 - vd / 2, 0, 2);
  // murs en briques
  box(pb, 'brick', w, H, dw, 0, PLINTH_H + H / 2, zc, 0, 1.6);

  if (!far) {
    // corniches et bandeaux d'étage
    for (let k = 1; k < floors; k++) box(pb, 'trim', w + 0.12, 0.14, dw + 0.12, 0, PLINTH_H + k * FLOOR_H, zc, 0, 2.5);
    box(pb, 'trim', w + 0.22, 0.22, dw + 0.22, 0, wallTop - 0.11, zc, 0, 2.5);
    // chaînages d'angle (pierres d'angle alternées)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        let alt = 0;
        for (let y = PLINTH_H + 0.15; y < wallTop - 0.3; y += 0.3) {
          const a = alt++ % 2 === 0 ? 0.42 : 0.28;
          box(pb, 'trim', a, 0.26, a, sx * (w / 2 - a / 2 + 0.03), y, zc + sz * (dw / 2 - a / 2 + 0.03), 0, 2.5);
        }
      }
    }
    // fenêtres de façade, porte, fenêtres latérales et arrière
    const nw = Math.max(2, Math.floor(w / 2.3));
    for (let f = 0; f < floors; f++) {
      const wy = PLINTH_H + f * FLOOR_H + 1.55;
      for (let i = 0; i < nw; i++) {
        const x = -w / 2 + (w / nw) * (i + 0.5);
        const lit = rand() < 0.42;
        if (f === 0 && i === Math.floor(nw / 2)) {
          // porte d'entrée en bois à double battant avec imposte vitrée
          box(pb, 'wood', 1.3, 2.3, 0.08, x, PLINTH_H + 1.15, zf + 0.02, 0, 1);
          box(pb, 'wood', 0.04, 2.2, 0.1, x, PLINTH_H + 1.12, zf + 0.04, 0, 1);
          box(pb, 'trim', 1.6, 0.14, 0.12, x, PLINTH_H + 2.75, zf + 0.04, 0, 2.5);
          pb.add(lit ? 'glassLit' : 'glass', unitPlane(), [x, PLINTH_H + 2.48, zf + 0.07], [0, 0, 0], [1.2, 0.32, 1]);
          continue;
        }
        addWindow(pb, x, wy, zf, 0.95, 1.5, lit, rand() < 0.25 ? 0.15 : rand() < 0.5 ? 0.6 : 1);
      }
      for (const s of [-1, 1]) {
        // pignon latéral : la fenêtre est centrée sur la partie fermée du mur (z = zc)
        addWindow(pb, s > 0 ? -zc : zc, wy, w / 2, 0.85, 1.4, rand() < 0.3, rand() < 0.5 ? 1 : 0.2, s > 0 ? Math.PI / 2 : -Math.PI / 2);
      }
      for (let i = 0; i < nw - 1; i++) {
        const x = -w / 2 + (w / (nw - 1)) * (i + 0.5);
        pb.add(rand() < 0.3 ? 'glassLit' : 'glass', unitPlane(), [x, wy, zc - dw / 2 - 0.012], [0, Math.PI, 0], [0.85, 1.35, 1]);
      }
    }
  } else {
    // LOD lointain : vitrages et appuis simplifiés
    const nw = Math.max(2, Math.floor(w / 2.3));
    for (let f = 0; f < floors; f++) {
      for (let i = 0; i < nw; i++) {
        const x = -w / 2 + (w / nw) * (i + 0.5);
        pb.add(rand() < 0.42 ? 'glassLit' : 'glass', unitPlane(), [x, PLINTH_H + f * FLOOR_H + 1.55, zf + 0.012], [0, 0, 0], [0.95, 1.5, 1]);
      }
    }
  }

  // varangue en bois sur toute la façade
  if (spec.varangue) {
    const posts = Math.max(3, Math.round(w / 2.2) + 1);
    const postH = wallTop - (PLINTH_H - 0.12);
    for (let i = 0; i < posts; i++) {
      const x = -w / 2 + 0.12 + ((w - 0.24) / (posts - 1)) * i;
      if (far) box(pb, 'wood', 0.16, postH, 0.16, x, PLINTH_H - 0.12 + postH / 2, d / 2 - 0.15, 0, 1);
      else pb.add('wood', turnedPost(postH), [x, PLINTH_H - 0.12, d / 2 - 0.15], [0, 0, 0], [1, 1, 1], { uvTile: 1 });
    }
    for (let k = 1; k < floors; k++) {
      const fy = PLINTH_H + k * FLOOR_H;
      box(pb, 'wood', w + 0.1, 0.14, vd, 0, fy, d / 2 - vd / 2, 0, 1);
      if (far) {
        box(pb, 'wood', w, 0.9, 0.05, 0, fy + 0.5, d / 2 - 0.15, 0, 1);
        continue;
      }
      // garde-corps : main courante, lisse basse, balustres
      box(pb, 'wood', w, 0.08, 0.1, 0, fy + 0.98, d / 2 - 0.15, 0, 1);
      box(pb, 'wood', w, 0.06, 0.08, 0, fy + 0.14, d / 2 - 0.15, 0, 1);
      for (let x = -w / 2 + 0.2; x < w / 2 - 0.1; x += 0.17) {
        box(pb, 'wood', 0.045, 0.8, 0.045, x, fy + 0.56, d / 2 - 0.15, 0, 1);
      }
      for (const s of [-1, 1]) {
        box(pb, 'wood', 0.08, 0.08, vd, s * (w / 2 - 0.04), fy + 0.98, d / 2 - vd / 2, 0, 1);
        for (let z = zf + 0.2; z < d / 2 - 0.2; z += 0.17) box(pb, 'wood', 0.045, 0.8, 0.045, s * (w / 2 - 0.04), fy + 0.56, z, 0, 1);
      }
    }
    // marches d'accès en pierre
    for (let st = 0; st < 2; st++) box(pb, 'stone', 1.6, 0.22, 0.34, 0, 0.11 + st * 0.22, d / 2 + 0.34 * (2 - st) - 0.17, 0, 2);
  }

  const { ridgeY } = addRoof(pb, w, d, wallTop, spec.hip, !far);
  if (spec.chimney && !far) {
    box(pb, 'brick', 0.55, 2.0, 0.55, w * 0.22, ridgeY - 0.6, -d * 0.18, 0, 1.6);
    box(pb, 'trim', 0.72, 0.1, 0.72, w * 0.22, ridgeY + 0.45, -d * 0.18, 0, 2.5);
  }

  const arch: Archetype = { key, slots: pb.build(), halfDepth: d / 2, halfWidth: w / 2 };
  archCache.set(key, arch);
  return arch;
}

// ---------------------------------------------------------------------------
// IMMEUBLES COMMERÇANTS COLONIAUX (Analakely, Behoririka, Andravoahangy, 67 Ha)
// ---------------------------------------------------------------------------
export const COMMERCIAL_COUNT = 3;

/** Étals : caisses de fruits / légumes, bidons, sacs de riz (couleurs de sommets). */
function addStall(pb: PartBuilder, x: number, z: number, rand: () => number) {
  const produce = [0xd62f1f, 0xf2c230, 0x4f8a2b, 0xe8792b, 0x7a3b8f, 0x9bc53d];
  for (let i = 0; i < 3; i++) {
    const cx = x - 0.9 + i * 0.9;
    box(pb, 'props', 0.8, 0.42, 0.55, cx, 0.21, z, 0, undefined, 0x8a6236);
    box(pb, 'props', 0.82, 0.04, 0.57, cx, 0.4, z, 0, undefined, 0x5e3f20);
    const col = produce[Math.floor(rand() * produce.length)];
    for (let k = 0; k < 6; k++) {
      pb.add('props', sharedGeo('fruit', () => new THREE.IcosahedronGeometry(0.09, 0)), [cx - 0.25 + (k % 3) * 0.25, 0.48, z - 0.12 + Math.floor(k / 3) * 0.24], [0, k, 0], [1, 1, 1], { color: col });
    }
  }
  // bidons jaunes et sacs de riz
  for (let i = 0; i < 2; i++) box(pb, 'props', 0.26, 0.42, 0.18, x + 1.6 + i * 0.3, 0.21, z + 0.1, 0.2 * i, undefined, 0xe0b21a);
  for (let i = 0; i < 2; i++) {
    pb.add('props', sharedGeo('sack', () => new THREE.SphereGeometry(0.3, 8, 6)), [x - 1.8, 0.24 + i * 0.36, z + 0.05], [0, i, 0], [1, 0.62, 0.72], { color: 0xe9e1cc });
  }
}

export function commercialArchetype(idx: number): Archetype {
  const variant = ((idx % COMMERCIAL_COUNT) + COMMERCIAL_COUNT) % COMMERCIAL_COUNT;
  const key = `commercial:${variant}`;
  const cached = archCache.get(key);
  if (cached) return cached;

  const rand = mulberry32(variant * 977 + 5);
  const pb = new PartBuilder();
  const w = 10;
  const d = 10;
  const floors = 2 + (variant % 2);
  const front = 1.3; // zone d'étals sur le trottoir
  const dw = d - front;
  const zc = -front / 2;
  const zf = zc + dw / 2;
  const groundH = 3.6;
  const H = groundH + (floors - 1) * FLOOR_H;

  box(pb, 'stone', w + 0.1, 0.35, dw + 0.1, 0, 0.175, zc, 0, 2);
  box(pb, 'stucco', w, H, dw, 0, 0.35 + H / 2, zc, 0, 2.5);
  // corniche, bandeau, chaînages
  box(pb, 'trim', w + 0.3, 0.3, dw + 0.3, 0, 0.35 + groundH, zc, 0, 2.5);
  box(pb, 'trim', w + 0.35, 0.35, dw + 0.35, 0, 0.35 + H, zc, 0, 2.5);
  for (const sx of [-1, 1]) box(pb, 'trim', 0.45, H, 0.08, sx * (w / 2 - 0.22), 0.35 + H / 2, zf + 0.04, 0, 2.5);

  // rez-de-chaussée : 2 boutiques
  const signs = [variant % SHOP_SIGNS.length, (variant + 2) % SHOP_SIGNS.length];
  [-1, 1].forEach((side, b) => {
    const bx = side * 2.45;
    if (b === 0) {
      // devanture vitrée encadrée de métal, éclairée en Golden Hour
      pb.add('glassLit', unitPlane(), [bx, 1.75, zf + 0.02], [0, 0, 0], [3.6, 2.5, 1]);
      for (const fx of [-1.8, -0.6, 0.6, 1.8]) box(pb, 'iron', 0.06, 2.6, 0.08, bx + fx, 1.75, zf + 0.05);
      box(pb, 'iron', 3.7, 0.08, 0.1, bx, 0.48, zf + 0.05);
      box(pb, 'iron', 3.7, 0.08, 0.1, bx, 3.02, zf + 0.05);
      // porte métallique
      box(pb, 'iron', 0.9, 2.3, 0.06, bx + 1.2, 1.5, zf + 0.06);
    } else {
      // rideau métallique à moitié levé sur l'intérieur sombre
      box(pb, 'props', 3.6, 2.6, 0.04, bx, 1.65, zf + 0.01, 0, undefined, 0x2e2219);
      pb.add('shutter', unitBox(), [bx, 2.55, zf + 0.06], [0, 0, 0], [3.6, 0.9, 0.05], { uvTile: 1 });
      box(pb, 'iron', 3.7, 0.16, 0.18, bx, 3.05, zf + 0.1);
    }
    // enseigne peinte à la main
    pb.add(`sign:${signs[b]}`, unitPlane(), [bx, 3.35, zf + 0.09], [0, 0, 0], [3.4, 0.62, 1]);
    // auvent en toile rayée incliné
    pb.add('awning', unitPlane(), [bx, 3.0, zf + 0.62], [-1.0, 0, 0], [3.9, 1.35, 1]);
    for (const fx of [-1.9, 1.9]) box(pb, 'iron', 0.03, 0.03, 1.1, bx + fx, 2.78, zf + 0.6, 0);
  });
  addStall(pb, -2.2, d / 2 - 0.5, rand);

  // étages : fenêtres à volets, balcons en fer forgé
  for (let f = 1; f < floors; f++) {
    const fy = 0.35 + groundH + (f - 1) * FLOOR_H;
    box(pb, 'concrete', w - 0.4, 0.14, 1.0, 0, fy + 0.05, zf + 0.5, 0, 2.5);
    box(pb, 'iron', w - 0.45, 0.05, 0.05, 0, fy + 1.05, zf + 0.98);
    box(pb, 'iron', w - 0.45, 0.04, 0.04, 0, fy + 0.2, zf + 0.98);
    for (let x = -w / 2 + 0.3; x < w / 2 - 0.25; x += 0.13) box(pb, 'iron', 0.022, 0.85, 0.022, x, fy + 0.62, zf + 0.98);
    for (const s of [-1, 1]) box(pb, 'iron', 0.05, 0.05, 1.0, s * (w / 2 - 0.22), fy + 1.05, zf + 0.5);
    for (let i = 0; i < 3; i++) {
      const x = -3.2 + i * 3.2;
      addWindow(pb, x, fy + 1.45, zf, 1.1, 1.9, rand() < 0.45, rand() < 0.5 ? 1 : 0.5);
    }
    // climatiseur en façade
    box(pb, 'props', 0.8, 0.5, 0.35, 4.1, fy + 2.4, zf + 0.18, 0, undefined, 0xd9d6cf);
    box(pb, 'props', 0.6, 0.36, 0.02, 4.1, fy + 2.4, zf + 0.36, 0, undefined, 0x55524c);
  }

  // toit-terrasse : acrotère, citerne d'eau, antennes
  const roofY = 0.35 + H;
  for (const s of [-1, 1]) {
    box(pb, 'stucco', w, 0.9, 0.18, 0, roofY + 0.45, zc + s * (dw / 2 - 0.09), 0, 2.5);
    box(pb, 'stucco', 0.18, 0.9, dw, s * (w / 2 - 0.09), roofY + 0.45, zc, 0, 2.5);
  }
  box(pb, 'concrete', w - 0.3, 0.1, dw - 0.3, 0, roofY + 0.05, zc, 0, 2.5);
  pb.add('props', sharedGeo('tank', () => new THREE.CylinderGeometry(0.65, 0.65, 1.3, 14)), [-2.6, roofY + 1.2, zc - 1.5], [0, 0, 0], [1, 1, 1], { color: variant === 1 ? 0x1e3a5f : 0x202020 });
  for (const [lx, lz] of [[-3.1, -2], [-2.1, -2], [-3.1, -1], [-2.1, -1]]) box(pb, 'iron', 0.06, 0.6, 0.06, lx, roofY + 0.3, zc + lz, 0);
  box(pb, 'iron', 0.04, 3.2, 0.04, 3, roofY + 1.6, zc - 2);
  box(pb, 'iron', 1.4, 0.03, 0.03, 3, roofY + 2.8, zc - 2);
  box(pb, 'iron', 1.0, 0.03, 0.03, 3, roofY + 2.4, zc - 2);
  pb.add('props', sharedGeo('dish', () => new THREE.SphereGeometry(0.4, 10, 6, 0, Math.PI * 2, 0, 0.9)), [1.6, roofY + 1.1, zc - 3], [-0.9, 0.6, 0], [1, 0.4, 1], { color: 0xeeeeee });

  const arch: Archetype = { key, slots: pb.build(), halfDepth: d / 2, halfWidth: w / 2 };
  archCache.set(key, arch);
  return arch;
}

// ---------------------------------------------------------------------------
// BÂTI PAR QUARTIER DE LA LIGNE 119 (d'après photos Wikimedia Commons)
// ---------------------------------------------------------------------------
function cachedArchetype(key: string, w: number, d: number, build: (pb: PartBuilder) => void): Archetype {
  let arch = archCache.get(key);
  if (!arch) {
    const pb = new PartBuilder();
    build(pb);
    arch = { key, slots: pb.build(), halfDepth: d / 2, halfWidth: w / 2 };
    archCache.set(key, arch);
  }
  return arch;
}

const glassPane = (pb: PartBuilder, x: number, y: number, z: number, w: number, h: number, lit = false) =>
  pb.add(lit ? 'glassLit' : 'glass', unitPlane(), [x, y, z], [0, 0, 0], [w, h, 1]);

export const POPULAR_COUNT = 3;
export const POPULAR_WALL_TINTS = [0x8fc4bd, 0xe6a8a2, 0xe8c27c, 0xa6bddb, 0xe3ddcd, 0xb2cba2];
export const TOLE_TINTS = [0xd0d3d6, 0xb4694a, 0x8faa9a, 0x9a554b, 0xc9bfae];

/** Maison basse des 67 Ha : murs peints, toit en tôle, volets, échoppe, palissade en tôle. */
export function popularArchetype(idx: number): Archetype {
  const v = ((idx % POPULAR_COUNT) + POPULAR_COUNT) % POPULAR_COUNT;
  const w = [6.4, 5.2, 7.4][v];
  const d = 5.4;
  const H = [2.8, 5.1, 3.0][v];
  return cachedArchetype(`popular:${v}`, w, d, (pb) => {
    const zf = d / 2;
    box(pb, 'stucco', w, H, d, 0, H / 2, 0, 0, 2.5);
    box(pb, 'concrete', w + 0.06, 0.45, d + 0.06, 0, 0.22, 0, 0, 2.5);
    const pitch = 0.38;
    const rise = Math.tan(pitch) * zf;
    const half = zf + 0.35;
    for (const s of [-1, 1]) {
      pb.add('tole', unitBox(), [0, H + rise - (Math.tan(pitch) * half) / 2 + 0.03, (s * half) / 2], [s * pitch, 0, 0], [w + 0.5, 0.05, half / Math.cos(pitch)], { uvTile: 1 });
      const tri = [V((s * w) / 2, H, -zf), V((s * w) / 2, H, zf), V((s * w) / 2, H + rise, 0)];
      pb.addMatrix('stucco', worldUV(polyGeo(s > 0 ? tri.reverse() : tri, 2.5), 2.5), new THREE.Matrix4());
    }
    const paint = [0x2f5d8a, 0x7a3b25, 0x2e6b52][v];
    const shutteredWindow = (x: number, y: number) => {
      glassPane(pb, x, y, zf + 0.012, 0.8, 0.95);
      for (const s of [-1, 1]) box(pb, 'props', 0.4, 1.02, 0.05, x + s * 0.63, y, zf + 0.04, 0, undefined, paint);
      box(pb, 'wood', 0.95, 0.07, 0.12, x, y - 0.52, zf + 0.05, 0, 1);
    };
    if (v === 2) {
      // échoppe : comptoir sombre, auvent de tôle, enseigne peinte
      // fond brun chaud (un noir pur se lisait comme un trou) et deux étagères garnies
      box(pb, 'props', 3.0, 1.9, 0.05, -1.5, 1.25, zf + 0.01, 0, undefined, 0x3b2a1e);
      const goods = [0xd62f1f, 0xf2c230, 0x2b6cb0, 0xe9e1cc, 0x4f8a2b, 0xe8792b];
      [1.4, 1.85].forEach((sy, row) => {
        box(pb, 'props', 2.8, 0.04, 0.12, -1.5, sy, zf + 0.06, 0, undefined, 0x6b4a2c);
        for (let k = 0; k < 8; k++) box(pb, 'props', 0.2, 0.24, 0.08, -2.7 + k * 0.34, sy + 0.14, zf + 0.06, 0, undefined, goods[(k * 5 + row * 3) % goods.length]);
      });
      box(pb, 'wood', 3.2, 0.12, 0.5, -1.5, 0.95, zf + 0.22, 0, 1);
      pb.add('tole', unitBox(), [-1.5, 2.45, zf + 0.55], [0.22, 0, 0], [3.5, 0.04, 1.2], { uvTile: 1 });
      pb.add('sign:1', unitPlane(), [-1.5, 2.85, zf + 0.04], [0, 0, 0], [3.0, 0.5, 1]);
      box(pb, 'props', 0.9, 2.0, 0.06, 1.2, 1.0, zf + 0.03, 0, undefined, paint);
      shutteredWindow(2.75, 1.55);
    } else {
      box(pb, 'props', 0.9, 2.0, 0.06, -w / 4, 1.0, zf + 0.03, 0, undefined, paint);
      shutteredWindow(w / 5, 1.5);
      if (v === 1) {
        for (const x of [-1.25, 1.25]) shutteredWindow(x, 3.85);
        box(pb, 'wood', w, 0.1, 0.7, 0, 2.75, zf + 0.35, 0, 1);
        box(pb, 'wood', w, 0.07, 0.07, 0, 3.5, zf + 0.68, 0, 1);
        for (let x = -w / 2 + 0.1; x < w / 2; x += 0.42) box(pb, 'wood', 0.05, 0.75, 0.05, x, 3.12, zf + 0.68, 0, 1);
      }
    }
    box(pb, 'tole', 1.7, 1.9, 0.06, w / 2 + 0.85, 0.95, zf - 0.1, 0, 1);
  });
}

export const APARTMENT_COUNT = 2;

/** Immeuble d'Ampefiloha : étages en bandeaux, vitrines en pied, citerne sur toit plat. */
export function apartmentArchetype(idx: number): Archetype {
  const v = ((idx % APARTMENT_COUNT) + APARTMENT_COUNT) % APARTMENT_COUNT;
  const w = 11;
  const d = 8;
  const floors = v === 0 ? 5 : 4;
  const wall = v === 0 ? 'stucco' : 'brick';
  return cachedArchetype(`apartment:${v}`, w, d, (pb) => {
    const H = floors * FLOOR_H;
    const zf = d / 2;
    box(pb, wall, w, H, d, 0, H / 2, 0, 0, v === 0 ? 2.5 : 1.6);
    for (let f = 1; f <= floors; f++) box(pb, 'concrete', w + 0.3, 0.2, d + 0.4, 0, f * FLOOR_H, 0, 0, 2.5);
    for (let f = 1; f < floors; f++) {
      for (let i = 0; i < 4; i++) {
        const x = -3.9 + i * 2.6;
        glassPane(pb, x, f * FLOOR_H + 1.55, zf + 0.012, 1.9, 1.4, (i + f) % 3 === 0);
        box(pb, 'iron', 0.05, 1.45, 0.05, x, f * FLOOR_H + 1.55, zf + 0.03);
      }
    }
    for (const x of [-2.7, 2.7]) glassPane(pb, x, 1.35, zf + 0.012, 4.4, 2.3, true);
    box(pb, 'concrete', 0.5, FLOOR_H, 0.3, 0, FLOOR_H / 2, zf + 0.1, 0, 2.5);
    pb.add(`sign:${v + 3}`, unitPlane(), [0, 2.72, zf + 0.22], [0, 0, 0], [9.6, 0.48, 1]);
    for (const s of [-1, 1]) {
      box(pb, wall, w, 0.8, 0.18, 0, H + 0.4, s * (zf - 0.09), 0, 2.5);
      box(pb, wall, 0.18, 0.8, d, s * (w / 2 - 0.09), H + 0.4, 0, 0, 2.5);
    }
    pb.add('props', sharedGeo('tank', () => new THREE.CylinderGeometry(0.65, 0.65, 1.3, 14)), [-2.5, H + 0.85, -1.5], [0, 0, 0], [1, 1, 1], { color: 0x202020 });
  });
}

/** Bâtiment de l'université d'Ankatso : brique, bandeaux de béton, brise-soleil, toit plat débordant. */
export function campusArchetype(): Archetype {
  const w = 12.6;
  const d = 7;
  return cachedArchetype('campus', w, d, (pb) => {
    const zf = d / 2;
    box(pb, 'brick', w, 6.2, d, 0, 3.1, 0, 0, 1.6);
    box(pb, 'concrete', w + 0.4, 0.3, d + 0.9, 0, 3.15, 0, 0, 2.5);
    box(pb, 'concrete', w + 0.8, 0.32, d + 1.4, 0, 6.35, 0, 0, 2.5);
    for (let f = 0; f < 2; f++) {
      for (let i = 0; i < 5; i++) {
        const x = -4.8 + i * 2.4;
        const y = 1.65 + f * 3.1;
        glassPane(pb, x, y, zf + 0.012, 1.7, 1.5);
        // châssis blancs : meneaux, traverse et appui
        for (const dx of [-0.85, 0, 0.85]) box(pb, 'trim', 0.07, 1.55, 0.06, x + dx, y, zf + 0.04, 0, 2.5);
        for (const dy of [-0.78, 0.35, 0.78]) box(pb, 'trim', 1.8, 0.07, 0.08, x, y + dy, zf + 0.05, 0, 2.5);
      }
    }
    for (let i = 0; i < 6; i++) box(pb, 'brick', 0.3, 6.1, 0.55, -6 + i * 2.4, 3.05, zf + 0.28, 0, 1.6);
  });
}

/** Pavillon au toit plissé en zigzag, repère du campus d'Ankatso. */
export function campusPavilionArchetype(): Archetype {
  const w = 13.5;
  const d = 8;
  return cachedArchetype('campusPavilion', w, d, (pb) => {
    box(pb, 'brick', w - 1.5, 6.2, d - 1, 0, 3.1, 0, 0, 1.6);
    for (const y of [3.15, 6.3]) box(pb, 'concrete', w, 0.3, d, 0, y, 0, 0, 2.5);
    for (let i = 0; i < 5; i++) glassPane(pb, -4.6 + i * 2.3, 1.6, (d - 1) / 2 + 0.012, 1.5, 1.6);
    glassPane(pb, 0, 7.8, (d - 2.4) / 2 + 0.012, w - 3, 2.4);
    box(pb, 'concrete', w - 3, 2.7, d - 2.4, 0, 7.8, 0, 0, 2.5);
    const seg = (w + 1) / 4;
    const a = 0.3;
    for (let i = 0; i < 4; i++) {
      pb.add('concrete', unitBox(), [-(w + 1) / 2 + seg * (i + 0.5), 10, 0], [0, 0, i % 2 ? a : -a], [seg / Math.cos(a), 0.22, d + 1.4], { uvTile: 2.5 });
    }
    for (let i = 0; i <= 4; i += 2) {
      box(pb, 'concrete', 0.22, 4.2, 0.22, -w / 2 + 0.3 + (i * (w - 0.6)) / 4, 8.4, d / 2 - 0.15, 0, 2.5);
    }
  });
}

// ---------------------------------------------------------------------------
// POLLUTION DES TROTTOIRS
// ---------------------------------------------------------------------------
export const LITTER_COUNT = 4;
// teintes ternies : boue et soleil, jamais de plastique neuf
const BAG_COLORS = [0x44424a, 0x3f5a82, 0xbdb8ab, 0x8d5566, 0x55504a, 0x55754c]; // quasi noirs = éclats plats au premier plan
const BOTTLE_COLORS = [0x8fa59e, 0x46603f, 0x6e4a2c, 0x9aaeb0];
const PAPER_COLORS = [0xb9ae97, 0x8f7553, 0xc4bca9, 0x6f5c44];
const CAN_COLORS = [0x7d3b34, 0x8d8b86, 0x3d5578, 0x9b7d38];

/** Tache au contour déchiqueté. */
const stainGeo = () =>
  sharedGeo('litter:stain', () => {
    const g = new THREE.CircleGeometry(1, 22);
    const p = g.getAttribute('position');
    for (let i = 1; i < p.count; i++) {
      const a = Math.atan2(p.getY(i), p.getX(i));
      const k = 1 + 0.3 * Math.sin(a * 3 + 1) + 0.18 * Math.sin(a * 7 + 2.4) + 0.12 * Math.sin(a * 11);
      p.setXY(i, Math.cos(a) * k, Math.sin(a) * k);
    }
    return g.rotateX(-Math.PI / 2);
  });

/** Un déchet posé au sol (repère local du groupe, y = 0 au sol). */
function addLitterPiece(pb: PartBuilder, rand: () => number, x: number, y: number, z: number, noPaper = false) {
  const r = rand();
  const yaw = rand() * Math.PI * 2;
  const pick = (list: number[]) => list[Math.floor(rand() * list.length)];
  if (r < 0.42) {
    // sac plastique aplati
    pb.add('props', sharedGeo('litter:bag', () => new THREE.IcosahedronGeometry(0.19, 0)), [x, y + 0.04, z], [0, yaw, 0], [1 + rand() * 0.8, 0.34, 0.75 + rand() * 0.6], { color: pick(BAG_COLORS) });
  } else if (r < 0.66) {
    // bouteille couchée
    pb.add('props', sharedGeo('litter:bottle', () => new THREE.CylinderGeometry(0.034, 0.04, 0.26, 6)), [x, y + 0.036, z], [Math.PI / 2, yaw, 0], [1, 1, 1], { color: pick(BOTTLE_COLORS) });
  } else if (r < 0.86 && !noPaper) {
    // carton / papier journal
    box(pb, 'props', 0.2 + rand() * 0.2, 0.01, 0.14 + rand() * 0.14, x, y + 0.006, z, yaw, undefined, pick(PAPER_COLORS));
  } else {
    // canette
    pb.add('props', sharedGeo('litter:can', () => new THREE.CylinderGeometry(0.032, 0.032, 0.12, 6)), [x, y + 0.032, z], [Math.PI / 2, yaw, 0], [1, 1, 1], { color: pick(CAN_COLORS) });
  }
}

/**
 * Déchets épars sur ~1,5 m (sacs plastique, bouteilles, cartons, canettes).
 * Variante `LITTER_COUNT` : bouteilles et sacs étirés dans le caniveau, le long de la route (+Z).
 */
export function litterArchetype(idx: number): Archetype {
  const n = LITTER_COUNT + 1;
  const v = ((idx % n) + n) % n;
  const gutter = v === LITTER_COUNT;
  return cachedArchetype(`litter:${v}`, 1.6, 1.6, (pb) => {
    const rand = mulberry32(v * 131 + 7);
    const count = gutter ? 6 : 6 + v * 2;
    if (!gutter) {
      // tache de crasse (eaux usées, huile) sous les déchets
      pb.add('props', stainGeo(), [0, 0.004, 0], [0, rand() * 3, 0], [0.35 + rand() * 0.3, 1, 0.5 + rand() * 0.4], { color: 0x86654c });
    }
    for (let i = 0; i < count; i++) {
      addLitterPiece(pb, rand, (rand() - 0.5) * (gutter ? 0.22 : 1.3), 0, (rand() - 0.5) * (gutter ? 2.4 : 1.5), gutter);
    }
  });
}

/** Boule cabossée : le bruit dépend de la position, les arêtes restent jointes. */
const lumpy = (key: string, seed: number, amount: number) =>
  sharedGeo(key, () => {
    const g = new THREE.IcosahedronGeometry(1, 1);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const k = 1 + amount * Math.sin(x * 5.1 + seed + z * 2.3) * Math.sin(y * 4.3 - z * 6.7 + seed * 2);
      p.setXYZ(i, x * k, y * k, z * k);
    }
    g.computeVertexNormals();
    return g;
  });

export const TRASH_PILE_COUNT = 4;

/**
 * Tas d'ordures : sacs éventrés, cartons mouillés, cagettes cassées, épluchures, bouteilles
 * aplaties, canettes, papiers et boue organique. Variantes 2 et 3 : gros tas.
 */
export function createTrashPile(idx: number): Archetype {
  const v = ((idx % TRASH_PILE_COUNT) + TRASH_PILE_COUNT) % TRASH_PILE_COUNT;
  const big = v >= 2;
  return cachedArchetype(`trashPile:${v}`, 1.6, 2.4, (pb) => {
    const rand = mulberry32(v * 977 + 41);
    const pick = (list: number[]) => list[Math.floor(rand() * list.length)];
    const sx = big ? 0.68 : 0.5;
    const sy = big ? 0.68 : 0.4;
    const sz = big ? 1.05 : 0.72;
    // point sur le dôme du tas (rr = 0 au sommet, 1 au pied)
    const spot = (): [number, number, number] => {
      const a = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand());
      return [Math.cos(a) * sx * rr, sy * Math.sqrt(Math.max(0, 1 - rr * rr * 0.9)) * 0.85, Math.sin(a) * sz * rr];
    };
    const tilt = (): [number, number, number] => [(rand() - 0.5) * 0.9, rand() * 6.283, (rand() - 0.5) * 0.9];
    // boue et matière organique à la base
    pb.add('props', stainGeo(), [0, 0.005, 0], [0, rand() * 3, 0], [sx * 1.15, 1, sz * 1.12], { color: 0x5a4332 });
    pb.add('props', lumpy('trash:mud', 2.7, 0.22), [0, 0, 0], [0, rand() * 6, 0], [sx * 0.92, sy * 0.62, sz * 0.9], { color: 0x2e251a });
    // sacs poubelle déformés, avec lambeaux déchirés
    for (let i = 0; i < (big ? 8 : 4); i++) {
      const [x, y, z] = spot();
      const r = 0.15 + rand() * 0.15;
      const color = pick([0x2f2e33, 0x31405c, 0x45423d, 0x2f2e33]);
      pb.add('props', lumpy(`trash:bag${i % 3}`, 1 + (i % 3) * 1.9, 0.38), [x, y * 0.8 + r * 0.3, z], tilt(), [r * (1 + rand() * 0.5), r * 0.75, r], { color });
      box(pb, 'props', r * 0.9, 0.008, r * 0.35, x + r * 0.8, y + 0.02, z, rand() * 6, undefined, color);
    }
    // cartons mouillés, écrasés et pliés
    for (let i = 0; i < (big ? 6 : 3); i++) {
      const [x, y, z] = spot();
      const color = pick([0x6b533a, 0x4f3d2b, 0x7a6248]);
      const rot = tilt();
      const w = 0.22 + rand() * 0.22;
      pb.add('props', unitBox(), [x, y + 0.03, z], rot, [w, 0.02, w * 0.7], { color });
      pb.add('props', unitBox(), [x + w * 0.4, y + 0.06, z], [rot[0] + 0.7, rot[1], rot[2]], [w * 0.5, 0.014, w * 0.5], { color });
    }
    // cagette cassée : lattes disjointes
    const [cx, , cz] = spot();
    for (let i = 0; i < (big ? 7 : 4); i++) {
      pb.add('props', unitBox(), [cx + (rand() - 0.5) * 0.25, 0.1 + sy * 0.5 + i * 0.022, cz + (rand() - 0.5) * 0.25],
        [(rand() - 0.5) * 0.5, (i % 2) * 1.57 + (rand() - 0.5) * 0.4, (rand() - 0.5) * 0.5], [0.46, 0.014, 0.05], { color: pick([0x7a5b3c, 0x5c4630]) });
    }
    // épluchures de fruits et légumes
    for (let i = 0; i < (big ? 14 : 8); i++) {
      const [x, y, z] = spot();
      pb.add('props', sharedGeo('trash:peel', () => new THREE.TorusGeometry(0.05, 0.012, 3, 6, Math.PI * 1.2).rotateX(-Math.PI / 2).scale(1, 0.4, 1)),
        [x * 1.15, y + 0.015, z * 1.15], tilt(), [1, 1, 1], { color: pick([0x8a7a2e, 0x5f6b2c, 0x94561f, 0x4a3a1c]) });
    }
    // bouteilles aplaties, canettes, papiers gras (sur le tas puis éparpillés autour)
    for (let i = 0; i < (big ? 20 : 11); i++) {
      const [x, y, z] = spot();
      addLitterPiece(pb, rand, x, y, z);
    }
    for (let i = 0; i < 7; i++) addLitterPiece(pb, rand, (rand() - 0.5) * sx * 3, 0, (rand() - 0.5) * sz * 3);
  });
}

/** Section de 6 m de caniveau à ciel ouvert : moellons irréguliers, boue et déchets à demi noyés. */
export function gutterArchetype(idx: number): Archetype {
  const v = ((idx % 3) + 3) % 3;
  return cachedArchetype(`gutter:${v}`, 0.9, 6, (pb) => {
    const rand = mulberry32(v * 419 + 5);
    const pick = (list: number[]) => list[Math.floor(rand() * list.length)];
    // x local ±0,33 = les deux parois ; y = 0 au niveau de la chaussée
    for (const s of [-1, 1]) {
      for (let z = -3; z < 2.95; ) {
        const len = Math.min(3 - z, 0.35 + rand() * 0.55);
        if (rand() > 0.07) {
          const h = 0.36 + rand() * 0.07;
          pb.add('props', unitBox(), [s * (0.36 + (rand() - 0.5) * 0.04), h / 2 - 0.13, z + len / 2],
            [(rand() - 0.5) * 0.08, (rand() - 0.5) * 0.12, (rand() - 0.5) * 0.14], [0.11 + rand() * 0.05, h, len * 0.94],
            { color: pick([0x625a4c, 0x4f473a, 0x6e6454, 0x443c2c]) });
        }
        z += len;
      }
    }
    for (let i = 0; i < 7; i++) {
      pb.add('props', lumpy('trash:mud', 2.7, 0.22), [(rand() < 0.5 ? -1 : 1) * (0.2 + rand() * 0.08), -0.05, (rand() - 0.5) * 5.6], [0, rand() * 6, 0],
        [0.09, 0.035 + rand() * 0.03, 0.2 + rand() * 0.25], { color: pick([0x3a2f1f, 0x2d2a1a]) });
    }
    // déchets à demi immergés (la surface de l'eau est à y = -0,03)
    for (let i = 0; i < 9; i++) addLitterPiece(pb, rand, (rand() - 0.5) * 0.45, -0.055, (rand() - 0.5) * 5.8, true);
  });
}

// ---------------------------------------------------------------------------
// INSTANCIATION PAR TRONÇONS + CULLING DE DISTANCE
// ---------------------------------------------------------------------------
export interface CulledChunks {
  meshes: { mesh: THREE.Object3D; zMin: number; zMax: number }[];
  update: (playerZ: number) => void;
}

const tmpObj = new THREE.Object3D();
const tmpCol = new THREE.Color();

/**
 * Instancie une liste (archétype, placements) en InstancedMesh par (archétype × slot × tronçon de route).
 * Le bounding sphere de chaque tronçon permet le frustum culling, `update` masque les tronçons lointains.
 */
export function instantiateArchetypes(
  parent: THREE.Object3D,
  entries: { arch: Archetype; placements: Placement[] }[],
  opts: { chunk?: number; viewDistance?: number; shadows?: boolean } = {}
): CulledChunks {
  const chunk = opts.chunk ?? 240;
  const viewDistance = opts.viewDistance ?? 310;
  const out: CulledChunks['meshes'] = [];
  for (const { arch, placements } of entries) {
    const byChunk = new Map<number, Placement[]>();
    for (const p of placements) {
      const c = Math.floor(p.z / chunk);
      const list = byChunk.get(c) ?? [];
      list.push(p);
      byChunk.set(c, list);
    }
    byChunk.forEach((list, c) => {
      arch.slots.forEach((geo, slot) => {
        const im = new THREE.InstancedMesh(geo, archetypeMaterial(slot), list.length);
        list.forEach((p, i) => {
          tmpObj.position.set(p.x, p.y, p.z);
          tmpObj.rotation.set(0, p.yaw, 0);
          tmpObj.scale.setScalar(p.scale ?? 1);
          tmpObj.updateMatrix();
          im.setMatrixAt(i, tmpObj.matrix);
          const tint = p.tints?.[slot];
          if (tint !== undefined) im.setColorAt(i, tmpCol.setHex(tint));
        });
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        if (slot === 'glassLit') staggerLitWindows(im, list.map((p) => p.x * 0.37 + p.z * 1.13));
        im.castShadow = (opts.shadows ?? true) && SHADOW_SLOTS.has(slot);
        im.receiveShadow = true;
        parent.add(im);
        out.push({ mesh: im, zMin: c * chunk - 30, zMax: (c + 1) * chunk + 30 });
      });
    });
  }
  return {
    meshes: out,
    update(playerZ) {
      for (const m of out) {
        const dz = playerZ < m.zMin ? m.zMin - playerZ : playerZ > m.zMax ? playerZ - m.zMax : 0;
        m.mesh.visible = dz < viewDistance;
      }
    }
  };
}

/** Version non instanciée (groupe de meshes partagés) pour les placements isolés. */
export function archetypeGroup(arch: Archetype, tints: Record<string, number> = {}): THREE.Group {
  const g = new THREE.Group();
  arch.slots.forEach((geo, slot) => {
    let mat = archetypeMaterial(slot);
    const tint = tints[slot];
    if (tint !== undefined) {
      mat = (mat as THREE.MeshStandardMaterial).clone();
      (mat as THREE.MeshStandardMaterial).color.setHex(tint);
      if (WALL_SLOTS.has(slot)) groundShade(mat); // clone() ne recopie pas onBeforeCompile
    }
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = SHADOW_SLOTS.has(slot);
    m.receiveShadow = true;
    g.add(m);
  });
  return g;
}

export const STUCCO_TINTS = [0xe8c98f, 0xf1e4c8, 0xd9a564, 0xe6b8a0, 0xcfd8c8, 0xf3dcb2, 0xd88f5c];
export const AWNING_TINTS = [0xc0392b, 0x1f6f43, 0x2b5d9a, 0xd98a1f, 0x7a2e5e];
export const BRICK_TINTS = [0xffffff, 0xf2e2da, 0xffe9dc, 0xe6d2c8, 0xfff2ea];

// ---------------------------------------------------------------------------
// MICRO-DÉTAILS DE RUE
// ---------------------------------------------------------------------------

/** Poteaux électriques béton/bois avec traverse + isolateurs, câbles affaissés (CatmullRomCurve3). */
export function buildPowerLines(parent: THREE.Object3D, points: THREE.Vector3[], yaws: number[]) {
  if (points.length === 0) return;
  const pbPole = new PartBuilder();
  pbPole.add('concrete', new THREE.CylinderGeometry(0.11, 0.17, 8.8, 8), [0, 4.4, 0], [0, 0, 0], [1, 1, 1], { uvTile: 2.5 });
  pbPole.add('wood', new THREE.BoxGeometry(1.9, 0.12, 0.12), [0, 8.2, 0], [0, 0, 0], [1, 1, 1], { uvTile: 1 });
  for (const x of [-0.8, 0, 0.8]) pbPole.add('props', new THREE.CylinderGeometry(0.035, 0.05, 0.16, 6), [x, 8.34, 0], [0, 0, 0], [1, 1, 1], { color: 0xe8e4dc });
  pbPole.add('props', new THREE.CylinderGeometry(0.22, 0.22, 0.65, 10), [0.25, 6.9, 0], [0, 0, 0], [1, 1, 1], { color: 0x6b6f72 });
  const slots = pbPole.build();
  slots.forEach((geo, slot) => {
    const im = new THREE.InstancedMesh(geo, slotMaterial(slot), points.length);
    points.forEach((p, i) => {
      tmpObj.position.copy(p);
      // traverse (X local) perpendiculaire à la route, alignée sur les attaches des câbles ci-dessous
      tmpObj.rotation.set(0, yaws[i], 0);
      tmpObj.scale.setScalar(1);
      tmpObj.updateMatrix();
      im.setMatrixAt(i, tmpObj.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = slot === 'concrete';
    parent.add(im);
  });

  const tubes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a.distanceTo(b) > 90) continue;
    for (const lat of [-0.8, 0, 0.8]) {
      const offA = new THREE.Vector3(Math.cos(yaws[i]) * lat, 8.4, -Math.sin(yaws[i]) * lat);
      const offB = new THREE.Vector3(Math.cos(yaws[i + 1]) * lat, 8.4, -Math.sin(yaws[i + 1]) * lat);
      const pa = a.clone().add(offA);
      const pbv = b.clone().add(offB);
      const mid = pa.clone().lerp(pbv, 0.5);
      mid.y -= 0.75 + (i % 3) * 0.12; // affaissement des câbles
      const curve = new THREE.CatmullRomCurve3([pa, pa.clone().lerp(mid, 0.55).setY(pa.y - 0.45), mid, pbv.clone().lerp(mid, 0.55).setY(pbv.y - 0.45), pbv]);
      tubes.push(new THREE.TubeGeometry(curve, 14, 0.014, 3, false));
    }
  }
  if (tubes.length) {
    const pb = new PartBuilder();
    tubes.forEach((t) => pb.addMatrix('c', t, new THREE.Matrix4()));
    const geo = pb.build().get('c')!;
    parent.add(new THREE.Mesh(geo, matPlain(0x15171a, 0.6)));
  }
}

/**
 * Murs de soutènement en pierre avec barbacanes + escaliers de quartier,
 * fusionnés par tronçons (UV monde continues).
 */
export function buildRetainingWallsAndStairs(
  parent: THREE.Object3D,
  walls: { x: number; y: number; z: number; yaw: number; h: number }[],
  stairs: { x: number; y: number; z: number; yaw: number; side: number }[],
  chunk = 300
): CulledChunks {
  const builders = new Map<number, PartBuilder>();
  const get = (z: number) => {
    const c = Math.floor(z / chunk);
    let b = builders.get(c);
    if (!b) builders.set(c, (b = new PartBuilder()));
    return b;
  };
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  for (const wll of walls) {
    const pb = get(wll.z);
    q.setFromEuler(new THREE.Euler(0, wll.yaw, 0));
    pb.addMatrix('stone', unitBox(), m.compose(new THREE.Vector3(wll.x, wll.y, wll.z), q, s.set(0.9, wll.h, 14.2)), { uvTile: 2 });
    // couronnement + barbacanes (drains)
    pb.addMatrix('trim', unitBox(), m.compose(new THREE.Vector3(wll.x, wll.y + wll.h / 2 + 0.06, wll.z), q, s.set(1.05, 0.12, 14.2)), { uvTile: 2.5 });
    for (const dz of [-4.5, 0, 4.5]) {
      const off = new THREE.Vector3(0, -wll.h / 2 + 0.45, dz).applyQuaternion(q);
      pb.addMatrix('props', sharedGeo('drain', () => new THREE.CylinderGeometry(0.06, 0.06, 1.0, 8).rotateZ(Math.PI / 2)), m.compose(off.add(new THREE.Vector3(wll.x, wll.y, wll.z)), q, s.set(1, 1, 1)), { color: 0x1a1714 });
    }
  }
  for (const st of stairs) {
    const pb = get(st.z);
    q.setFromEuler(new THREE.Euler(0, st.yaw, 0));
    const steps = 14;
    // marches pleines montant en s'éloignant de la route
    for (let k = 0; k < steps; k++) {
      const off = new THREE.Vector3(st.side * (k * 0.32), -1.8 + 0.09 * (k + 1), 0).applyQuaternion(q);
      pb.addMatrix('stone', unitBox(), m.compose(off.add(new THREE.Vector3(st.x, st.y, st.z)), q, s.set(0.34, 0.18 * (k + 1), 1.8)), { uvTile: 2 });
    }
    // rampes en fer suivant la pente (atan(0.18 / 0.32) ≈ 0.51 rad)
    for (const dz of [-1, 1]) {
      const a = new THREE.Vector3(st.side * 2.1, 0.55, dz * 0.95).applyQuaternion(q);
      pb.addMatrix('iron', unitBox(), m.compose(a.add(new THREE.Vector3(st.x, st.y, st.z)), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, st.yaw, st.side * 0.51)), s.set(5.2, 0.04, 0.04)));
    }
  }
  const meshes: CulledChunks['meshes'] = [];
  builders.forEach((pb, c) => {
    pb.build().forEach((geo, slot) => {
      const mesh = new THREE.Mesh(geo, slotMaterial(slot));
      mesh.castShadow = slot === 'stone';
      mesh.receiveShadow = true;
      parent.add(mesh);
      meshes.push({ mesh, zMin: c * chunk - 30, zMax: (c + 1) * chunk + 30 });
    });
  });
  return {
    meshes,
    update(playerZ) {
      for (const mm of meshes) {
        const dz = playerZ < mm.zMin ? mm.zMin - playerZ : playerZ > mm.zMax ? playerZ - mm.zMax : 0;
        mm.mesh.visible = dz < 330;
      }
    }
  };
}
