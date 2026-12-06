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
    default:
      return matVertexColor();
  }
}

const SHADOW_SLOTS = new Set(['brick', 'stone', 'roof', 'stucco', 'wood', 'concrete']);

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
      box(pb, 'props', 3.6, 2.6, 0.04, bx, 1.65, zf + 0.01, 0, undefined, 0x1a1512);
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
  const viewDistance = opts.viewDistance ?? 420;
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
        const im = new THREE.InstancedMesh(geo, slotMaterial(slot), list.length);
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
    let mat = slotMaterial(slot);
    const tint = tints[slot];
    if (tint !== undefined) {
      mat = (mat as THREE.MeshStandardMaterial).clone();
      (mat as THREE.MeshStandardMaterial).color.setHex(tint);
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
        mm.mesh.visible = dz < 460;
      }
    }
  };
}
