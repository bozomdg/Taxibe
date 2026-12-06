import * as THREE from 'three';
import { BAY, OPEN, TILE, signUV, tileUV, type UVRect } from './houseAtlas';

/**
 * Géométrie procédurale des maisons de Tana, fusionnée par tronçon de rue.
 * Toutes les faces partagent l'atlas de façades : murs découpés en travées de ~3 m
 * (fenêtre, porte, boutique…), toits à deux ou quatre pans avec débords, sous-faces
 * et rives, varangues sur poteaux, volets, rideaux de boutique, enseignes et
 * soubassements qui descendent jusqu'au terrain.
 */

export type V3 = [number, number, number];

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const nrm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const lin = (a: V3, b: V3, s: number, c: V3, t: number): V3 => [
  a[0] + b[0] * s + c[0] * t,
  a[1] + b[1] * s + c[1] * t,
  a[2] + b[2] * s + c[2] * t
];

export function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clipAxis(p: number[], axis: 0 | 1, v: number, keepGreater: boolean): number[] {
  const out: number[] = [];
  const m = p.length / 2;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const av = p[i * 2 + axis];
    const bv = p[j * 2 + axis];
    const ain = keepGreater ? av >= v : av <= v;
    const bin = keepGreater ? bv >= v : bv <= v;
    if (ain) out.push(p[i * 2], p[i * 2 + 1]);
    if (ain !== bin) {
      const t = (v - av) / (bv - av);
      out.push(p[i * 2] + (p[j * 2] - p[i * 2]) * t, p[i * 2 + 1] + (p[j * 2 + 1] - p[i * 2 + 1]) * t);
    }
  }
  return out;
}

/** Tampon de géométrie (positions relatives au centre du tronçon pour la précision) */
export class GeoBuf {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];
  private nv = 0;

  constructor(
    readonly cx: number,
    readonly cy: number,
    readonly cz: number
  ) {}

  get empty() {
    return this.nv === 0;
  }

  private vert(p: V3, n: V3, u: number, v: number, c: V3) {
    this.pos.push(p[0] - this.cx, p[1] - this.cy, p[2] - this.cz);
    this.nrm.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    this.col.push(c[0], c[1], c[2]);
    return this.nv++;
  }

  /** a bas-gauche, b bas-droite, c haut-droite, d haut-gauche (vu de la face visible) */
  quad(a: V3, b: V3, c: V3, d: V3, r: UVRect, col: V3, s0 = 0, t0 = 0, s1 = 1, t1 = 1) {
    const n = nrm(cross(sub(b, a), sub(d, a)));
    const U = (s: number) => r[0] + (r[2] - r[0]) * s;
    const V = (t: number) => r[1] + (r[3] - r[1]) * t;
    const i0 = this.vert(a, n, U(s0), V(t0), col);
    const i1 = this.vert(b, n, U(s1), V(t0), col);
    const i2 = this.vert(c, n, U(s1), V(t1), col);
    const i3 = this.vert(d, n, U(s0), V(t1), col);
    this.idx.push(i0, i1, i2, i0, i2, i3);
  }

  /** Quad visible des deux côtés (garde-corps, volets, auvents) */
  quad2(a: V3, b: V3, c: V3, d: V3, r: UVRect, col: V3, s0 = 0, t0 = 0, s1 = 1, t1 = 1) {
    this.quad(a, b, c, d, r, col, s0, t0, s1, t1);
    this.quad(b, a, d, c, r, col, s1, t0, s0, t1);
  }

  /** Rectangle du plan O + s·es + t·et (normale es × et), case entière étirée */
  face(O: V3, es: V3, et: V3, sa: number, sb: number, ta: number, tb: number, r: UVRect, col: V3, s0 = 0, t0 = 0, s1 = 1, t1 = 1) {
    this.quad(lin(O, es, sa, et, ta), lin(O, es, sb, et, ta), lin(O, es, sb, et, tb), lin(O, es, sa, et, tb), r, col, s0, t0, s1, t1);
  }

  /**
   * Polygone convexe (s, t) — sens trigonométrique vu de la face visible — du plan
   * O + s·es + t·et, découpé en cases de `cell` mètres de l'atlas (motif raccordable).
   */
  planar(O: V3, es: V3, et: V3, poly: number[], tile: number, col: V3, s0 = 0, t0 = 0, cell = 3) {
    const r = tileUV(tile);
    const n = nrm(cross(es, et));
    let minS = Infinity;
    let maxS = -Infinity;
    let minT = Infinity;
    let maxT = -Infinity;
    for (let i = 0; i < poly.length; i += 2) {
      minS = Math.min(minS, poly[i]);
      maxS = Math.max(maxS, poly[i]);
      minT = Math.min(minT, poly[i + 1]);
      maxT = Math.max(maxT, poly[i + 1]);
    }
    const i0 = Math.floor((minS - s0) / cell + 1e-4);
    const i1 = Math.ceil((maxS - s0) / cell - 1e-4) - 1;
    const j0 = Math.floor((minT - t0) / cell + 1e-4);
    const j1 = Math.ceil((maxT - t0) / cell - 1e-4) - 1;
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const cs = s0 + i * cell;
        const ct = t0 + j * cell;
        let pts = poly;
        if (minS < cs - 1e-6 || maxS > cs + cell + 1e-6 || minT < ct - 1e-6 || maxT > ct + cell + 1e-6) {
          pts = clipAxis(pts, 0, cs, true);
          if (pts.length >= 6) pts = clipAxis(pts, 0, cs + cell, false);
          if (pts.length >= 6) pts = clipAxis(pts, 1, ct, true);
          if (pts.length >= 6) pts = clipAxis(pts, 1, ct + cell, false);
        }
        if (pts.length < 6) continue;
        const base = this.nv;
        for (let k = 0; k < pts.length; k += 2) {
          const s = pts[k];
          const t = pts[k + 1];
          this.vert(
            lin(O, es, s, et, t),
            n,
            r[0] + (r[2] - r[0]) * Math.min(1, Math.max(0, (s - cs) / cell)),
            r[1] + (r[3] - r[1]) * Math.min(1, Math.max(0, (t - ct) / cell)),
            col
          );
        }
        const m = pts.length / 2;
        for (let k = 1; k < m - 1; k++) this.idx.push(base, base + k, base + k + 1);
      }
    }
  }

  /** Boîte orientée (axes directs ax × ay = az), faces : bits +x −x +y −y +z −z */
  box(C: V3, ax: V3, ay: V3, az: V3, hx: number, hy: number, hz: number, tile: number, col: V3, faces = 63) {
    const r = tileUV(tile);
    const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];
    const F = (dir: V3, d: number, es: V3, et: V3, hs: number, ht: number) => {
      const O: V3 = [C[0] + dir[0] * d, C[1] + dir[1] * d, C[2] + dir[2] * d];
      this.face(O, es, et, -hs, hs, -ht, ht, r, col, 0, 0, Math.min(1, (2 * hs) / 3), Math.min(1, (2 * ht) / 3));
    };
    if (faces & 1) F(ax, hx, neg(az), ay, hz, hy);
    if (faces & 2) F(neg(ax), hx, az, ay, hz, hy);
    if (faces & 4) F(ay, hy, neg(ax), az, hx, hz);
    if (faces & 8) F(neg(ay), hy, ax, az, hx, hz);
    if (faces & 16) F(az, hz, ax, ay, hx, hy);
    if (faces & 32) F(neg(az), hz, neg(ax), ay, hx, hy);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.nv > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// ------------------------------------------------------------------ maisons

export type HouseKind = 'trano' | 'shop' | 'villa' | 'block' | 'small' | 'far';
export type RoofKind = 'gable' | 'hip' | 'flat' | 'mono';

export interface HouseDesc {
  /** Milieu de la façade avant, au niveau du plancher bas (monde) */
  x: number;
  y: number;
  z: number;
  /** Direction horizontale unitaire qui s'éloigne de la rue (axe local +z) */
  dx: number;
  dz: number;
  /** Altitude monde du bas des fondations */
  base: number;
  W: number;
  D: number;
  floors: number;
  kind: HouseKind;
  wall: number;
  wallCol: V3;
  trimCol: V3;
  roofCol: V3;
  roofTile: number;
  roof: RoofKind;
  pitch: number;
  /** Profondeur de la varangue (0 = aucune) */
  varangue: number;
  /** Rez-de-chaussée commerçant côté rue */
  shop: boolean;
  seed: number;
}

const FH = 3;
const WHITE: V3 = [1, 1, 1];
const scaleC = (c: V3, f: number): V3 => [c[0] * f, c[1] * f, c[2] * f];

export function buildHouse(g: GeoBuf, h: HouseDesc) {
  const rnd = mulberry(h.seed);
  const EX: V3 = [h.dz, 0, -h.dx];
  const EY: V3 = [0, 1, 0];
  const EZ: V3 = [h.dx, 0, h.dz];
  const nEX: V3 = [-EX[0], 0, -EX[2]];
  const nEZ: V3 = [-EZ[0], 0, -EZ[2]];
  const L = (x: number, y: number, z: number): V3 => [h.x + EX[0] * x + EZ[0] * z, h.y + y, h.z + EX[2] * x + EZ[2] * z];
  const far = h.kind === 'far';
  const W2 = h.W / 2;
  const D = h.D;
  const yT = h.floors * FH;
  const parapet = h.roof === 'flat' ? 0.9 : 0;
  const row = h.wall * 8;
  const vd = h.varangue;
  const yb = h.base - h.y;

  // ---- 1. Soubassement jusqu'au terrain (pierre si la fondation est haute)
  {
    const zf = vd > 0 ? -vd - 0.05 : -0.04;
    const pt = 0.3 - yb > 0.95 ? TILE.STONE : TILE.PLINTH;
    const pc: V3 = pt === TILE.STONE ? scaleC(WHITE, 0.95) : scaleC(WHITE, 0.9);
    const e = 0.04;
    const sides: [V3, V3, V3, number][] = [
      [L(W2 + e, 0, zf), nEX, EY, h.W + 2 * e],
      [L(-W2 - e, 0, zf), EZ, EY, D - zf + e],
      [L(-W2 - e, 0, D + e), EX, EY, h.W + 2 * e],
      [L(W2 + e, 0, D + e), nEZ, EY, D - zf + e]
    ];
    for (const [O, es, et, len] of sides) {
      g.planar(O, es, et, [0, yb, len, yb, len, 0.3, 0, 0.3], pt, pc, 0, yb, far ? 6 : 3);
    }
    if (vd > 0) {
      // Dalle de la varangue au rez-de-chaussée
      g.planar(L(W2, 0.3, zf), nEX, EZ, [0, 0, h.W, 0, h.W, -zf, 0, -zf], TILE.CONCRETE, scaleC(WHITE, 0.92));
    }
  }

  // ---- 2. Façades par travées
  const walls: { a: [number, number]; b: [number, number]; role: 'front' | 'side' | 'back' }[] = [
    { a: [W2, 0], b: [-W2, 0], role: 'front' },
    { a: [-W2, 0], b: [-W2, D], role: 'side' },
    { a: [-W2, D], b: [W2, D], role: 'back' },
    { a: [W2, D], b: [W2, 0], role: 'side' }
  ];
  const nbFront = Math.max(1, Math.round(h.W / (far ? 3.2 : 3)));
  const shopBays = new Set<number>();
  let doorBay = Math.floor(nbFront / 2);
  if (h.shop) {
    if (nbFront >= 3) {
      doorBay = nbFront - 1;
      for (let i = 0; i < nbFront - 1; i++) if (h.kind !== 'block' || i % 2 === 0 || rnd() < 0.5) shopBays.add(i);
    } else if (nbFront === 2) {
      shopBays.add(0);
      doorBay = 1;
    } else {
      shopBays.add(0);
      doorBay = -1;
    }
  }
  const shutterRnd = mulberry(h.seed * 7 + 3);

  for (const w of walls) {
    const A = L(w.a[0], 0, w.a[1]);
    const B = L(w.b[0], 0, w.b[1]);
    const len = Math.hypot(B[0] - A[0], B[2] - A[2]);
    const r: V3 = [(B[0] - A[0]) / len, 0, (B[2] - A[2]) / len];
    const out = cross(r, EY);
    const nb = w.role === 'front' ? nbFront : Math.max(1, Math.round(len / (far ? 3.2 : 3)));
    const bw = len / nb;
    for (let f = 0; f < h.floors; f++) {
      for (let i = 0; i < nb; i++) {
        let v: number;
        if (w.role === 'front') {
          if (f === 0) v = shopBays.has(i) ? BAY.SHOP : i === doorBay ? BAY.DOOR : BAY.WIN_GR;
          else if (h.kind === 'block') v = i % 2 === 0 ? BAY.FRENCH : BAY.WIN;
          else if (vd > 0 && f === 1 && i === Math.floor(nb / 2)) v = BAY.FRENCH;
          else v = BAY.WIN;
        } else if (w.role === 'back') {
          if (f === 0) v = rnd() < 0.5 ? BAY.WIN_GR : BAY.PLAIN_GR;
          else v = rnd() < 0.55 ? BAY.WIN : rnd() < 0.5 ? BAY.SMALL : BAY.PLAIN;
        } else if (h.kind === 'block') {
          v = f === 0 ? BAY.PLAIN_GR : rnd() < 0.3 ? BAY.SMALL : BAY.PLAIN;
        } else {
          if (f === 0) v = rnd() < 0.25 ? BAY.WIN_GR : BAY.PLAIN_GR;
          else v = rnd() < 0.3 ? BAY.WIN : rnd() < 0.4 ? BAY.SMALL : BAY.PLAIN;
        }
        const O: V3 = [A[0] + r[0] * bw * i, A[1] + f * FH, A[2] + r[2] * bw * i];
        g.face(O, r, EY, 0, bw, 0, FH, tileUV(row + v), h.wallCol);
        if (far) continue;
        // Repère de la travée : (tx, ty) en mètres de la case, décalé de o vers l'extérieur
        const k = bw / 3;
        const P = (tx: number, ty: number, o: number): V3 => [
          O[0] + r[0] * tx * k + out[0] * o,
          O[1] + ty,
          O[2] + r[2] * tx * k + out[2] * o
        ];
        const leaf = (xa: number, xb: number, ya: number, yb2: number, o: number) =>
          g.quad(P(xa, ya, o), P(xb, ya, o), P(xb, yb2, o), P(xa, yb2, o), tileUV(TILE.SLATS), h.trimCol);
        if (v === BAY.WIN || v === BAY.WIN_GR || v === BAY.FRENCH) {
          const [x0, y0w, x1, y1] = v === BAY.FRENCH ? OPEN.french : OPEN.win;
          const hw = (x1 - x0) / 2;
          const st = shutterRnd();
          if (st < 0.55) {
            leaf(x0 - hw, x0, y0w, y1, 0.03);
            leaf(x1, x1 + hw, y0w, y1, 0.03);
          } else if (st < 0.8) {
            leaf(x0, x0 + hw, y0w, y1, 0.035);
            leaf(x0 + hw, x1, y0w, y1, 0.035);
          } else {
            leaf(x0, x0 + hw, y0w, y1, 0.035);
            leaf(x1, x1 + hw, y0w, y1, 0.03);
          }
          // Balcon en béton + garde-corps devant les portes-fenêtres (immeubles, maisons à étage)
          if (v === BAY.FRENCH && vd === 0) {
            const bx0 = x0 - 0.35;
            const bx1 = x1 + 0.35;
            const dep = 0.85;
            const C = P((bx0 + bx1) / 2, -0.07, dep / 2);
            g.box(C, r, EY, out, ((bx1 - bx0) * k) / 2, 0.07, dep / 2, TILE.CONCRETE, scaleC(h.wallCol, 0.95), 1 | 2 | 4 | 8 | 16);
            const rt = h.kind === 'block' ? TILE.RAIL : TILE.BALUSTER;
            const rc = h.kind === 'block' ? scaleC(h.trimCol, 0.6) : h.trimCol;
            const rr = tileUV(rt);
            g.quad2(P(bx0, 0, dep), P(bx1, 0, dep), P(bx1, 1, dep), P(bx0, 1, dep), rr, rc, 0, 0, 1, 1);
            g.quad2(P(bx0, 0, 0), P(bx0, 0, dep), P(bx0, 1, dep), P(bx0, 1, 0), rr, rc, 0, 0, 0.3, 1);
            g.quad2(P(bx1, 0, dep), P(bx1, 0, 0), P(bx1, 1, 0), P(bx1, 1, dep), rr, rc, 0, 0, 0.3, 1);
          }
        } else if (v === BAY.DOOR) {
          const [x0, , x1, y1] = OPEN.door;
          g.quad(P(x0, 0, 0.02), P(x1, 0, 0.02), P(x1, y1, 0.02), P(x0, y1, 0.02), tileUV(TILE.DOOR_LEAF), scaleC(h.trimCol, 0.85));
        } else if (v === BAY.SHOP) {
          const [x0, , x1, y1] = OPEN.shop;
          const roll = shutterRnd() < 0.25 ? y1 : 0.25 + shutterRnd() * 0.9;
          const rc: V3 = shutterRnd() < 0.5 ? [0.62, 0.62, 0.6] : h.trimCol;
          g.quad(
            P(x0, y1 - roll, 0.03),
            P(x1, y1 - roll, 0.03),
            P(x1, y1, 0.03),
            P(x0, y1, 0.03),
            tileUV(TILE.ROLLER),
            rc,
            0,
            0,
            Math.min(1, ((x1 - x0) * k) / 3),
            Math.min(1, roll / 3)
          );
          // Coffre du rideau
          g.box(P((x0 + x1) / 2, y1 + 0.06, 0.08), r, EY, out, ((x1 - x0) * k) / 2 + 0.04, 0.06, 0.06, TILE.PAINT, scaleC(rc, 0.9), 1 | 2 | 4 | 8 | 16);
        }
      }
    }
    if (far || w.role !== 'front' || !h.shop || shopBays.size === 0) continue;
    // Enseigne peinte au-dessus des boutiques + auvent en tôle
    let first = Infinity;
    let last = -Infinity;
    shopBays.forEach((i) => {
      first = Math.min(first, i);
      last = Math.max(last, i);
    });
    const k = bw / 3;
    const sx0 = first * bw + 0.3 * k - 0.1;
    const sx1 = last * bw + 2.7 * k + 0.1;
    const S = (s: number, y: number, o: number): V3 => [A[0] + r[0] * s + out[0] * o, A[1] + y, A[2] + r[2] * s + out[2] * o];
    const sign = Math.floor(rnd() * 1000);
    g.quad(S(sx0, 2.58, 0.05), S(sx1, 2.58, 0.05), S(sx1, 2.96, 0.05), S(sx0, 2.96, 0.05), signUV(sign), WHITE);
    if (rnd() < 0.45) {
      const ac: V3 = [
        [0.55, 0.16, 0.12],
        [0.2, 0.36, 0.22],
        [0.18, 0.3, 0.5],
        [0.62, 0.48, 0.2]
      ][Math.floor(rnd() * 4)] as V3;
      g.quad2(S(sx0, 2.48, 0.02), S(sx1, 2.48, 0.02), S(sx1, 2.2, 1.35), S(sx0, 2.2, 1.35), tileUV(TILE.TIN_PAINT), ac, 0, 0, 1, 0.45);
    }
  }

  // ---- 3. Varangue (balcon couvert en bois sur poteaux, façade avant)
  const lp = 0.3;
  if (vd > 0 && !far) {
    const eaveZ = -(vd + 0.3);
    const yEave = yT - (vd + 0.3) * Math.tan(lp);
    const postC: V3 = rnd() < 0.5 ? [0.86, 0.84, 0.8] : h.trimCol;
    const n = Math.max(2, Math.round(h.W / 2.6) + 1);
    const zp = -vd + 0.12;
    const yTop = yT - (vd - 0.12) * Math.tan(lp);
    for (let i = 0; i < n; i++) {
      const x = -W2 + 0.12 + (i * (h.W - 0.24)) / (n - 1);
      const C = L(x, (0.3 + yTop) / 2, zp);
      g.box(C, EX, EY, EZ, 0.09, (yTop - 0.3) / 2, 0.09, TILE.WOOD, postC, 1 | 2 | 16 | 32);
    }
    if (h.floors >= 2) {
      // Plancher de l'étage + garde-corps
      g.box(L(0, FH - 0.09, -vd / 2), EX, EY, EZ, W2, 0.09, vd / 2, TILE.WOOD_DARK, WHITE, 1 | 2 | 4 | 8 | 32);
      const br = tileUV(TILE.BALUSTER);
      const segs = Math.max(1, Math.round(h.W / 3));
      for (let s = 0; s < segs; s++) {
        const xa = W2 - (s * h.W) / segs;
        const xb = W2 - ((s + 1) * h.W) / segs;
        g.quad2(L(xa, FH, -vd + 0.04), L(xb, FH, -vd + 0.04), L(xb, FH + 0.95, -vd + 0.04), L(xa, FH + 0.95, -vd + 0.04), br, h.trimCol);
      }
      for (const sx of [-1, 1]) {
        const x = sx * (W2 - 0.04);
        g.quad2(L(x, FH, sx > 0 ? -vd : 0), L(x, FH, sx > 0 ? 0 : -vd), L(x, FH + 0.95, sx > 0 ? 0 : -vd), L(x, FH + 0.95, sx > 0 ? -vd : 0), br, h.trimCol, 0, 0, vd / 3, 1);
      }
    }
    // Toit en appentis de la varangue
    const ov = 0.25;
    const up: V3 = [EZ[0] * Math.cos(lp), Math.sin(lp), EZ[2] * Math.cos(lp)];
    const tl = (0.05 - eaveZ) / Math.cos(lp);
    const th = 0.12;
    g.planar(L(0, yEave + th, eaveZ), nEX, up, [-(W2 + ov), 0, W2 + ov, 0, W2 + ov, tl, -(W2 + ov), tl], h.roofTile, h.roofCol);
    g.face(L(0, yEave, eaveZ), EX, up, -(W2 + ov), W2 + ov, 0, tl, tileUV(TILE.WOOD_DARK), WHITE);
    g.face(L(0, yEave, eaveZ), nEX, EY, -(W2 + ov), W2 + ov, 0, th, tileUV(TILE.PAINT), h.trimCol, 0, 0, 1, 0.05);
  }

  // ---- 4. Toiture
  const th = far ? 0 : 0.14;
  const rc = h.roofCol;
  const cell = far ? 6 : 3;
  if (h.roof === 'gable') {
    const p = h.pitch;
    const tp = Math.tan(p);
    const cp = Math.cos(p);
    const of = vd > 0 ? 0 : far ? 0.3 : 0.45;
    const ob = far ? 0.3 : 0.45;
    const og = far ? 0.2 : 0.3;
    const thv = th / cp;
    const upF: V3 = [EZ[0] * cp, Math.sin(p), EZ[2] * cp];
    const upB: V3 = [-EZ[0] * cp, Math.sin(p), -EZ[2] * cp];
    const sw = W2 + og;
    const lf = (D / 2 + of) / cp;
    const lb = (D / 2 + ob) / cp;
    g.planar(L(0, yT - of * tp + thv, -of), nEX, upF, [-sw, 0, sw, 0, sw, lf, -sw, lf], h.roofTile, rc, 0, 0, cell);
    g.planar(L(0, yT - ob * tp + thv, D + ob), EX, upB, [-sw, 0, sw, 0, sw, lb, -sw, lb], h.roofTile, rc, 0, 0, cell);
    // Pignons
    const gh = (D / 2) * tp;
    const gt = row + BAY.PLAIN;
    g.planar(L(-W2, yT, 0), EZ, EY, [0, 0, D, 0, D / 2, gh], gt, h.wallCol, 0, 0, cell);
    g.planar(L(W2, yT, D), nEZ, EY, [0, 0, D, 0, D / 2, gh], gt, h.wallCol, 0, 0, cell);
    if (!far) {
      const wd = tileUV(TILE.WOOD_DARK);
      g.face(L(0, yT - of * tp, -of), EX, upF, -sw, sw, 0, lf, wd, WHITE);
      g.face(L(0, yT - ob * tp, D + ob), nEX, upB, -sw, sw, 0, lb, wd, WHITE);
      const fas = tileUV(TILE.PAINT);
      const fc = scaleC(h.trimCol, 0.8);
      g.face(L(0, yT - of * tp, -of), nEX, EY, -sw, sw, 0, thv, fas, fc, 0, 0, 1, 0.06);
      g.face(L(0, yT - ob * tp, D + ob), EX, EY, -sw, sw, 0, thv, fas, fc, 0, 0, 1, 0.06);
      // Rives (tranches du toit sur les pignons)
      for (const sx of [1, -1]) {
        const es = sx > 0 ? nEZ : EZ;
        const O = L(sx * sw, yT, 0);
        const zs = (z: number) => (sx > 0 ? -z : z);
        const ya = -of * tp;
        const yc = -ob * tp;
        const front = [zs(D / 2), gh, zs(-of), ya, zs(-of), ya + thv, zs(D / 2), gh + thv];
        const back = [zs(D + ob), yc, zs(D / 2), gh, zs(D / 2), gh + thv, zs(D + ob), yc + thv];
        const poly = (pts: number[]) => {
          // Remet le polygone dans le sens trigonométrique si besoin
          let a = 0;
          for (let i = 0; i < pts.length; i += 2) {
            const j = (i + 2) % pts.length;
            a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
          }
          if (a >= 0) return pts;
          const rev: number[] = [];
          for (let i = pts.length - 2; i >= 0; i -= 2) rev.push(pts[i], pts[i + 1]);
          return rev;
        };
        g.planar(O, es, EY, poly(front), TILE.PAINT, fc, 0, 0, 30);
        g.planar(O, es, EY, poly(back), TILE.PAINT, fc, 0, 0, 30);
      }
      // Faîtage
      const ridgeC = scaleC(rc, 0.78);
      const rw = 0.16;
      const yr = yT + gh + thv + 0.02;
      g.face(L(0, yr - rw * tp, D / 2 - rw), nEX, upF, -sw, sw, 0, rw / cp + 0.02, tileUV(h.roofTile), ridgeC, 0, 0, 1, 0.08);
      g.face(L(0, yr - rw * tp, D / 2 + rw), EX, upB, -sw, sw, 0, rw / cp + 0.02, tileUV(h.roofTile), ridgeC, 0, 0, 1, 0.08);
    }
  } else if (h.roof === 'hip') {
    const p = h.pitch;
    const tp = Math.tan(p);
    const cp = Math.cos(p);
    const sp = Math.sin(p);
    const ob = far ? 0.3 : 0.45;
    // Faîtage le long de x, de longueur W − D (la maison est au moins aussi large que profonde)
    const rl = Math.max(0, W2 - D / 2);
    const ye = yT - ob * tp + th;
    const tr = (D / 2 + ob) / cp;
    const upF: V3 = [EZ[0] * cp, sp, EZ[2] * cp];
    const upB: V3 = [-EZ[0] * cp, sp, -EZ[2] * cp];
    const upR: V3 = [-EX[0] * cp, sp, -EX[2] * cp];
    const upL: V3 = [EX[0] * cp, sp, EX[2] * cp];
    const sw = W2 + ob;
    g.planar(L(0, ye, -ob), nEX, upF, [-sw, 0, sw, 0, rl, tr, -rl, tr], h.roofTile, rc, 0, 0, cell);
    g.planar(L(0, ye, D + ob), EX, upB, [-sw, 0, sw, 0, rl, tr, -rl, tr], h.roofTile, rc, 0, 0, cell);
    g.planar(L(sw, ye, 0), nEZ, upR, [-(D + ob), 0, ob, 0, -D / 2, tr], h.roofTile, rc, 0, 0, cell);
    g.planar(L(-sw, ye, 0), EZ, upL, [-ob, 0, D + ob, 0, D / 2, tr], h.roofTile, rc, 0, 0, cell);
    if (!far) {
      // Sous-face horizontale du débord + bandeaux de rive
      const y0 = yT - ob * tp;
      const hd = D / 2 + ob;
      g.face(L(0, y0, D / 2), EX, EZ, -sw, sw, -hd, hd, tileUV(TILE.WOOD_DARK), WHITE);
      const fas = tileUV(TILE.PAINT);
      const fc = scaleC(h.trimCol, 0.8);
      g.face(L(0, y0, D + ob), EX, EY, -sw, sw, 0, th, fas, fc, 0, 0, 1, 0.06);
      g.face(L(0, y0, -ob), nEX, EY, -sw, sw, 0, th, fas, fc, 0, 0, 1, 0.06);
      g.face(L(sw, y0, D / 2), nEZ, EY, -hd, hd, 0, th, fas, fc, 0, 0, 1, 0.06);
      g.face(L(-sw, y0, D / 2), EZ, EY, -hd, hd, 0, th, fas, fc, 0, 0, 1, 0.06);
    }
  } else if (h.roof === 'mono') {
    // Appentis : haut côté rue, pente douce vers l'arrière
    const p = h.pitch;
    const tp = Math.tan(p);
    const cp = Math.cos(p);
    const rise = D * tp;
    const ofr = 0.4;
    const obk = 0.3;
    const up: V3 = [-EZ[0] * cp, Math.sin(p), -EZ[2] * cp];
    const len = (D + ofr + obk) / cp;
    const sw = W2 + 0.25;
    g.planar(L(0, yT - obk * tp + th, D + obk), EX, up, [-sw, 0, sw, 0, sw, len, -sw, len], h.roofTile, rc, 0, 0, cell);
    if (!far) g.face(L(0, yT - obk * tp, D + obk), nEX, up, -sw, sw, 0, len, tileUV(TILE.WOOD_DARK), WHITE);
    const wt = row + BAY.PLAIN;
    g.planar(L(-W2, yT, 0), EZ, EY, [0, 0, D, 0, 0, rise], wt, h.wallCol, 0, 0, cell);
    g.planar(L(W2, yT, D), nEZ, EY, [0, 0, D, 0, D, rise], wt, h.wallCol, 0, 0, cell);
    g.planar(L(W2, yT, 0), nEX, EY, [0, 0, h.W, 0, h.W, rise, 0, rise], wt, h.wallCol, 0, 0, cell);
  } else {
    // Toit-terrasse : acrotère, dalle, citerne et poteaux en attente (chantier « à suivre »)
    const pt = row + BAY.PLAIN;
    const e = 0.2;
    const sides: [V3, V3, number][] = [
      [L(W2, yT, 0), nEX, h.W],
      [L(-W2, yT, 0), EZ, D],
      [L(-W2, yT, D), EX, h.W],
      [L(W2, yT, D), nEZ, D]
    ];
    for (const [O, es, len] of sides) {
      g.planar(O, es, EY, [0, 0, len, 0, len, parapet, 0, parapet], pt, h.wallCol, 0, 0, cell);
    }
    if (!far) {
      const inner: [V3, V3, number][] = [
        [L(-W2 + e, yT, e), EX, h.W - 2 * e],
        [L(W2 - e, yT, D - e), nEX, h.W - 2 * e],
        [L(-W2 + e, yT, D - e), nEZ, D - 2 * e],
        [L(W2 - e, yT, e), EZ, D - 2 * e]
      ];
      for (const [O, es, len] of inner) {
        g.face(O, es, EY, 0, len, 0, parapet, tileUV(pt), scaleC(h.wallCol, 0.85), 0, 0, Math.min(1, len / 3), parapet / 3);
      }
      const cap = tileUV(TILE.CONCRETE);
      g.face(L(0, yT + parapet, 0), nEX, EZ, -W2, W2, 0, e, cap, WHITE, 0, 0, 1, 0.07);
      g.face(L(0, yT + parapet, D - e), nEX, EZ, -W2, W2, 0, e, cap, WHITE, 0, 0, 1, 0.07);
      g.face(L(W2, yT + parapet, 0), nEX, EZ, 0, e, e, D - e, cap, WHITE, 0, 0, 0.07, 1);
      g.face(L(-W2, yT + parapet, 0), nEX, EZ, -e, 0, e, D - e, cap, WHITE, 0, 0, 0.07, 1);
      g.planar(L(W2 - e, yT + 0.05, e), nEX, EZ, [0, 0, h.W - 2 * e, 0, h.W - 2 * e, D - 2 * e, 0, D - 2 * e], TILE.CONCRETE, scaleC(WHITE, 0.85));
      // Citerne d'eau
      const tc: V3 = rnd() < 0.5 ? [0.85, 0.85, 0.82] : [0.18, 0.32, 0.55];
      const tx = (rnd() - 0.5) * (h.W - 3);
      const tz = D * (0.35 + rnd() * 0.3);
      g.box(L(tx, yT + 0.75, tz), EX, EY, EZ, 0.65, 0.7, 0.65, TILE.PAINT, tc, 1 | 2 | 4 | 16 | 32);
      if (h.kind !== 'block' && rnd() < 0.6) {
        for (const [sx, sz] of [
          [-1, 0],
          [1, 0],
          [-1, 1],
          [1, 1]
        ]) {
          const C = L(sx * (W2 - e - 0.15), yT + 0.35, e + 0.15 + sz * (D - 2 * e - 0.3));
          g.box(C, EX, EY, EZ, 0.13, 0.35, 0.13, TILE.CONCRETE, scaleC(WHITE, 0.9), 1 | 2 | 4 | 16 | 32);
        }
      }
    }
  }
}
