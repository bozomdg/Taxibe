import * as THREE from 'three';
import type { TaxibeLine } from '../../data/madagascarData';
import type { RoadQuery } from '../vehiclePhysics';
import { type RouteFrame, isOpenLand, makeLakeBasin } from '../tanaGeo';
import { makeGroundHeight } from '../roadOverhaul';
import { WORLD_Z0, WORLD_Z_AFTER, inTerminusFootprint, roadTermini } from '../terminus';
import { getHouseMaterial, TILE, WALL_BLOCK, WALL_BRICK, WALL_PLASTER, tileUV } from './houseAtlas';
import { GeoBuf, buildHouse, mulberry, type HouseDesc, type HouseKind, type RoofKind, type V3 } from './houseGeometry';

/**
 * Ville en flux : les maisons (rangées de rue + collines) sont générées par tronçons de
 * 120 m autour du bus et libérées derrière lui. Le placement (lots, styles, couleurs) est
 * calculé une fois et reste stable : un tronçon reconstruit est identique.
 */

const CHUNK = 120;
const Z_ORIGIN = 200;
const AHEAD = 780;
const BEHIND = 260;

/** Zones circulaires interdites (monde) : monuments, lac, arbres… */
export interface Obstacle {
  x: number;
  z: number;
  r: number;
}

/** Colline-skyline (ellipsoïde) : on ne pose pas de maison à l'intérieur */
export interface SkylineHill {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  /** Rotation autour de y (rad) */
  rot: number;
}

export interface CityStreamerOptions {
  frame?: RouteFrame;
  stopZs: number[];
  maxAnisotropy: number;
  shadows: boolean;
  obstacles?: Obstacle[];
  hills?: SkylineHill[];
  /** Rues transversales (côté, z) : une ruelle qui monte dans le quartier */
  crossStreets?: { z: number; side: number }[];
}

export interface CityStreamer {
  update: (playerZ: number) => void;
  dispose: () => void;
  /** Nombre de maisons prévues (diagnostic) */
  readonly houseCount: number;
}

interface Lot {
  z: number;
  off: number;
  side: number;
  row: number;
  W: number;
  D: number;
  far: boolean;
  jit: number;
  seed: number;
  kind: HouseKind;
  floors: number;
}

const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const lin = (hex: number): V3 => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
const PLASTER = [0xeadbb8, 0xe9cba2, 0xdca56a, 0xcbd8c4, 0xbccfda, 0xe8bcab, 0xf1ede3, 0xe4d17e, 0xdac9b6, 0xd2dbc9, 0xe0a98f].map(lin);
const BLOCK = [0xdcd8d0, 0xd2cbbb, 0xe2d8c2, 0xccd2d5, 0xd9c6a9].map(lin);
const TRIM = [0x7a5233, 0x2f6b45, 0x2c5f8d, 0x79a6c9, 0xeae7df, 0x7d8287, 0x7d2f22, 0x2f8c84, 0x5a3a24, 0x3d6f9e].map(lin);
const ROOF_PAINT = [0xa33a2a, 0x3f6e47, 0x3a5e85, 0x6b4a32, 0x8a2f24, 0x9a4a28].map(lin);

export function createCityStreamer(
  scene: THREE.Scene,
  line: TaxibeLine,
  road: RoadQuery,
  L: number,
  opts: CityStreamerOptions
): CityStreamer {
  const frame = opts.frame;
  const S = frame?.sectors;
  const ground = makeGroundHeight(line, road, S);
  const group = new THREE.Group();
  group.name = 'cityStreamer';
  scene.add(group);
  const mat = getHouseMaterial(opts.maxAnisotropy);
  const nearStop = (z: number, r: number) => opts.stopZs.some((s) => Math.abs(s - z) < r);
  const obstacles = opts.obstacles ?? [];
  const hills = opts.hills ?? [];
  const cross = opts.crossStreets ?? [];

  /** Repère route → monde : centre de chaussée, normale unitaire (vers +x) */
  const frameAt = (z: number) => {
    const m = road.getRoadSlopeX(z);
    const len = Math.hypot(m, 1);
    return { x: road.getRoadX(z), y: road.getRoadY(z), nx: 1 / len, nz: -m / len };
  };
  const world = (z: number, off: number) => {
    const f = frameAt(z);
    return { x: f.x + f.nx * off, z: z + f.nz * off };
  };
  const lakeBasin = makeLakeBasin(S, road);
  /** Poids de la cuvette du lac Anosy en (z, décalage signé) : 0 hors de la cuvette */
  const lakeW = (z: number, off: number) => {
    if (!S || !S.lakeOff || Math.sign(off) !== S.lakeSide) return 0;
    const p = world(z, off);
    return lakeBasin(p.x, p.z);
  };
  const tunnelCut = (z: number) => !!S && line.id === 'ligne-119' && S.tunnelEnd > S.tunnelStart && z > S.tunnelStart - 90 && z < S.tunnelEnd + 90;
  const termini = roadTermini(road);
  /** (z, décalage signé) sur la place d'une gare routière (élargie de margin) */
  const onPlaza = (z: number, off: number, margin = 0) => {
    const p = world(z, off);
    return inTerminusFootprint(termini, p.x, p.z, margin);
  };

  const blockedByObstacle = (z: number, off: number, rad: number) => {
    const p = world(z, off);
    for (const o of obstacles) if (Math.hypot(p.x - o.x, p.z - o.z) < o.r + rad) return true;
    for (const h of hills) {
      const wx = p.x - h.x;
      const wz = p.z - h.z;
      if (Math.abs(wx) > Math.max(h.sx, h.sz) + rad || Math.abs(wz) > Math.max(h.sx, h.sz) + rad) continue;
      const c = Math.cos(h.rot);
      const s = Math.sin(h.rot);
      const dx = (c * wx - s * wz) / (h.sx + rad);
      const dz = (s * wx + c * wz) / (h.sz + rad);
      const d2 = dx * dx + dz * dz;
      if (d2 >= 1) continue;
      // Surface de l'ellipsoïde au-dessus du sol à cet endroit → maison enterrée
      if (h.y + h.sy * Math.sqrt(1 - d2) > ground(z, off) - 1) return true;
    }
    return false;
  };

  // ------------------------------------------------------------ 1. Rangées de rue (Tana)
  const lots: Lot[] = [];
  if (frame && S) {
    const is119 = line.id === 'ligne-119';
    const is194 = line.id === 'ligne-194';
    const FRONT = [13.2, 26.6, 40.2];
    const zoneBlocked = (z0: number, z1: number, side: number) => {
      if (tunnelCut(z0) || tunnelCut(z1)) return true;
      if (is194 && side === -1 && Math.abs((z0 + z1) / 2 - S.stadiumZ) < 75) return true;
      if (is119 && z0 < S.avenueEnd) return true;
      for (const c of cross) if (c.side === side && z1 > c.z - 4.5 && z0 < c.z + 4.5) return true;
      return false;
    };
    let seed = 1;
    // Rangées de rue : sur la ligne (tirage d'origine, inchangé), puis le long des routes
    // qui continuent au-delà des deux gares routières
    const runs: { a: number; b: number; ext: boolean; salt: number }[] = [
      { a: -90, b: L + 260, ext: false, salt: 0 },
      { a: WORLD_Z0 + 12, b: -90, ext: true, salt: 501 },
      { a: L + 260, b: L + WORLD_Z_AFTER - 20, ext: true, salt: 907 }
    ];
    for (const run of runs)
    for (const side of [-1, 1]) {
      for (let row = 0; row < 3; row++) {
        const R = mulberry(9001 + row * 131 + (side > 0 ? 7 : 0) + line.id.length * 17 + run.salt);
        let z = run.a + R() * 6;
        while (z < run.b) {
          const in67 = is119 && z < S.blocksFrom && row < 2;
          let kind: HouseKind;
          const k = R();
          if (in67) kind = k < 0.7 ? 'block' : 'shop';
          else if (row === 0) kind = k < 0.48 ? 'shop' : k < 0.8 ? 'trano' : k < 0.9 ? 'villa' : 'small';
          else kind = k < 0.45 ? 'trano' : k < 0.62 ? 'villa' : k < 0.85 ? 'shop' : 'small';
          if (is194 && kind === 'shop' && row > 0 && R() < 0.5) kind = 'trano';
          let W: number;
          let D: number;
          let floors: number;
          if (kind === 'block') {
            W = 16 + R() * 8;
            D = 10 + R() * 2;
            floors = 4;
          } else if (kind === 'villa') {
            W = 9 + R() * 3;
            D = 7.5 + R() * 1.5;
            floors = R() < 0.45 ? 1 : 2;
          } else if (kind === 'shop') {
            W = 6 + R() * 3;
            D = 8 + R() * 3;
            floors = R() < 0.55 ? 2 : 3;
          } else if (kind === 'small') {
            W = 4.6 + R() * 2;
            D = 4.5 + R() * 1.6;
            floors = 1;
          } else {
            W = 7 + R() * 3;
            D = 6.5 + R() * 2.5;
            const f = R();
            floors = f < 0.1 ? 1 : f < 0.85 ? 2 : 3;
          }
          if (row === 2) D = Math.min(D, 9.5);
          const gapR = R();
          const gap = gapR < 0.68 ? 0.5 + R() * 1.1 : gapR < 0.9 ? 2.4 + R() * 2.2 : 6 + R() * 5;
          const z0 = z;
          const z1 = z + W;
          z = z1 + gap;
          if (run.ext ? z1 > run.b : zoneBlocked(z0 - 1, z1 + 1, side)) continue;
          if (isOpenLand(S, z0) || isOpenLand(S, z1)) continue;
          const off = FRONT[row] + (row === 0 ? R() * 1.2 : R() * 1.6);
          const zc = (z0 + z1) / 2;
          if (blockedByObstacle(zc, side * (off + D / 2), Math.hypot(W, D) / 2)) continue;
          // Rien sur la place des gares routières (la graine avance quand même : les
          // maisons suivantes restent identiques)
          if (onPlaza(zc, side * (off + D / 2), Math.hypot(W, D) / 2 + 1.5)) {
            seed++;
            continue;
          }
          // Rien entre la route et le lac : la rive reste dégagée
          const lakeProbe: [number, number][] = [[z0, off], [z1, off], [zc, off + D / 2], [z0, off + D], [z1, off + D]];
          if (lakeProbe.some(([pz, po]) => lakeW(pz, side * po) > 0.02)) continue;
          lots.push({ z: zc, off, side, row, W, D, far: false, jit: 0, seed: seed++ * 7919 + row, kind, floors });
        }
      }
    }
  }

  // ------------------------------------------------------------ 2. Maisons des collines (lointaines)
  {
    const sec = S;
    const tS = sec ? sec.tunnelStart : 660;
    const tE = sec ? sec.tunnelEnd : 960;
    const lS = sec ? sec.lakeStart : 1160;
    const lE = sec ? sec.lakeEnd : 1640;
    const lakeSide = sec ? sec.lakeSide : 1;
    const bS = sec?.behoririkaStart ?? 3100;
    const bE = sec?.behoririkaEnd ?? 3600;
    // Carte réelle : la colline du tunnel se bâtit (relief exact), le lac se teste par sa cuvette
    const blocked = (z: number, off: number) =>
      isOpenLand(sec, z) ||
      (line.id === 'ligne-119' &&
        ((!sec && ((z > tS - 60 && z < tE + 60) || (z > lS && z < lE && Math.sign(off) === lakeSide))) || (z > bS && z < bE && off > 0))) ||
      (line.id === 'kofmad-rn7' && ((z > 170 && z < 370) || (off < 0 && z > 420 && z < 1300))) ||
      (line.id === 'ligne-194' && !!sec && off < 0 && z > sec.campusFrom - 90);
    // Mêmes rangées et même tirage que les anciennes maisons de colline (les eucalyptus
    // de roadOverhaul occupent les cases laissées libres)
    const rows = [-56, -72, -92, -118, -148, 56, 72, 92, 118, 148];
    const minOff = frame ? 53 : 20;
    for (let z = -13 * 66; z < L + WORLD_Z_AFTER - 40; z += 13) {
      rows.forEach((off, ri) => {
        const r = rnd(z * 0.37 + ri * 13.7);
        if (blocked(z, off) || nearStop(z, 12)) return;
        if (r <= 0.28) return;
        if (onPlaza(z, off, 14)) return;
        const zz = z + (r - 0.5) * 7;
        let o = off + (rnd(z + ri) - 0.5) * 12;
        const W = 5 + r * 4;
        const D = Math.min(W, 5 + rnd(zz + 9) * 3);
        if (Math.abs(o) - D / 2 - 0.8 < minOff) o = Math.sign(o) * (minOff + D / 2 + 0.8);
        if (lakeW(zz, o) > 0.02) return;
        if (blockedByObstacle(zz, o, Math.hypot(W, D) / 2)) return;
        lots.push({
          z: zz,
          off: Math.abs(o),
          side: Math.sign(o),
          row: 9,
          W,
          D,
          far: true,
          jit: (rnd(off) - 0.5) * 0.6,
          seed: Math.floor(r * 1e6) + ri * 31,
          kind: 'far',
          floors: Math.min(3, 1 + Math.floor(r * 3.4))
        });
      });
    }
  }

  // ------------------------------------------------------------ 3. Description complète d'un lot
  const describe = (lot: Lot): HouseDesc => {
    const R = mulberry(lot.seed);
    const f = frameAt(lot.z);
    let dx = lot.side * f.nx;
    let dz = lot.side * f.nz;
    if (lot.jit !== 0) {
      const c = Math.cos(lot.jit);
      const s = Math.sin(lot.jit);
      const ndx = dx * c - dz * s;
      dz = dx * s + dz * c;
      dx = ndx;
    }
    let fx: number;
    let fzw: number;
    let y0: number;
    let base: number;
    if (lot.far) {
      // Lot = centre de la maison ; échantillons aux quatre coins
      const c = world(lot.z, lot.side * lot.off);
      fx = c.x - dx * (lot.D / 2);
      fzw = c.z - dz * (lot.D / 2);
      const hs = [
        ground(lot.z - lot.W / 2, lot.side * (lot.off - lot.D / 2)),
        ground(lot.z + lot.W / 2, lot.side * (lot.off - lot.D / 2)),
        ground(lot.z - lot.W / 2, lot.side * (lot.off + lot.D / 2)),
        ground(lot.z + lot.W / 2, lot.side * (lot.off + lot.D / 2)),
        ground(lot.z, lot.side * lot.off)
      ];
      y0 = Math.max(...hs) + 0.1;
      base = Math.min(...hs) - 0.6;
    } else {
      const c = world(lot.z, lot.side * lot.off);
      fx = c.x;
      fzw = c.z;
      const so = lot.side * lot.off;
      const sb = lot.side * (lot.off + lot.D);
      const front = [ground(lot.z - lot.W / 2, so), ground(lot.z, so), ground(lot.z + lot.W / 2, so)];
      const back = [ground(lot.z - lot.W / 2, sb), ground(lot.z + lot.W / 2, sb), ground(lot.z, so + lot.side * lot.D * 0.5)];
      y0 = Math.max(...front) + 0.15;
      base = Math.min(...front, ...back) - 0.35;
    }

    const kind = lot.kind;
    let wall = WALL_PLASTER;
    let roof: RoofKind = 'gable';
    let roofTile: number = TILE.ROOF_TILES;
    let pitch = 0.8;
    let varangue = 0;
    const pick = <T,>(a: T[]) => a[Math.floor(R() * a.length)];
    const shade = (c: V3, a: number, b: number): V3 => {
      const k = a + R() * (b - a);
      return [c[0] * k, c[1] * k, c[2] * k];
    };
    let wallCol: V3 = shade(pick(PLASTER), 0.92, 1.04);
    const trimCol: V3 = shade(pick(TRIM), 0.9, 1.05);
    const natural = (): V3 => {
      const k = 0.86 + R() * 0.2;
      return [k, k * (0.97 + R() * 0.04), k * (0.94 + R() * 0.06)];
    };
    let roofCol: V3 = natural();
    const roofPick = (tiles: number, oldTiles: number, tin: number, rust: number) => {
      const u = R();
      if (u < tiles) return TILE.ROOF_TILES;
      if (u < tiles + oldTiles) return TILE.ROOF_TILES_OLD;
      if (u < tiles + oldTiles + tin) return TILE.TIN;
      if (u < tiles + oldTiles + tin + rust) return TILE.TIN_RUST;
      return TILE.TIN_PAINT;
    };
    let floors = lot.floors;
    let shop = false;
    switch (kind) {
      case 'block':
        wall = WALL_BLOCK;
        wallCol = shade(pick(BLOCK), 0.9, 1.02);
        roof = 'flat';
        shop = lot.row === 0 && R() < 0.6;
        break;
      case 'shop':
        wall = R() < 0.22 ? WALL_BRICK : WALL_PLASTER;
        if (wall === WALL_BRICK) wallCol = natural();
        shop = lot.row === 0;
        {
          const u = R();
          roof = u < 0.4 ? 'flat' : u < 0.6 ? 'mono' : 'gable';
        }
        pitch = roof === 'mono' ? 0.14 + R() * 0.08 : 0.5 + R() * 0.2;
        roofTile = roofPick(0.15, 0.05, 0.35, 0.3);
        break;
      case 'villa':
        wall = WALL_PLASTER;
        varangue = R() < 0.4 ? 1.8 + R() * 0.5 : 0;
        roof = varangue > 0 ? 'gable' : 'hip';
        pitch = roof === 'hip' ? 0.55 + R() * 0.15 : 0.7 + R() * 0.15;
        roofTile = roofPick(0.5, 0.15, 0.1, 0.1);
        break;
      case 'small':
        wall = R() < 0.5 ? WALL_BRICK : WALL_PLASTER;
        if (wall === WALL_BRICK) wallCol = natural();
        roof = R() < 0.6 ? 'mono' : 'gable';
        pitch = roof === 'mono' ? 0.12 + R() * 0.08 : 0.55 + R() * 0.15;
        roofTile = roofPick(0.05, 0.1, 0.25, 0.55);
        break;
      case 'far':
        wall = R() < 0.55 ? WALL_BRICK : WALL_PLASTER;
        if (wall === WALL_BRICK) wallCol = natural();
        roof = R() < 0.72 ? 'gable' : 'hip';
        pitch = roof === 'hip' ? 0.5 + R() * 0.2 : 0.65 + R() * 0.3;
        roofTile = roofPick(0.35, 0.2, 0.15, 0.2);
        break;
      default: {
        // Trano gasy : briques, toit pentu, varangue en bois
        wall = R() < 0.7 ? WALL_BRICK : WALL_PLASTER;
        if (wall === WALL_BRICK) wallCol = natural();
        if (floors <= 2 && R() < 0.62) varangue = 1.6 + R() * 0.6;
        roof = 'gable';
        pitch = 0.75 + R() * 0.2;
        roofTile = roofPick(0.35, 0.2, 0.15, 0.2);
        shop = lot.row === 0 && R() < 0.25;
      }
    }
    if (roofTile === TILE.TIN_PAINT) roofCol = shade(pick(ROOF_PAINT), 0.9, 1.05);
    if (roof === 'hip' && lot.W < lot.D) roof = 'gable';
    if (varangue > 0) floors = Math.min(floors, 2);
    return {
      x: fx,
      y: y0,
      z: fzw,
      dx,
      dz,
      base,
      W: lot.W,
      D: lot.D,
      floors,
      kind,
      wall,
      wallCol,
      trimCol,
      roofCol,
      roofTile,
      roof,
      pitch,
      varangue,
      shop,
      seed: lot.seed
    };
  };

  // ------------------------------------------------------------ 4. Sols : parvis et ruelles
  const upQuad = (g: GeoBuf, a: V3, b: V3, c: V3, d: V3, tile: number, s0: number, t0: number, s1: number, t1: number) => {
    // Remet le quad face au ciel quel que soit le côté de la rue
    const ux = b[0] - a[0];
    const uz = b[2] - a[2];
    const vx = d[0] - a[0];
    const vz = d[2] - a[2];
    const ny = uz * vx - ux * vz;
    if (ny >= 0) g.quad(a, b, c, d, tileUV(tile), [1, 1, 1], s0, t0, s1, t1);
    else g.quad(b, a, d, c, tileUV(tile), [1, 1, 1], s1, t0, s0, t1);
  };
  const lerp3 = (p: V3, q: V3, t: number): V3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];

  const buildGrounds = (g: GeoBuf, za: number, zb: number) => {
    if (!frame) return;
    const STEP = 3;
    for (const side of [-1, 1]) {
      for (let z = za; z < zb - 0.01; z += STEP) {
        const z2 = Math.min(zb, z + STEP);
        if (tunnelCut(z) || tunnelCut(z2) || isOpenLand(S, z)) continue;
        if (cross.some((c) => c.side === side && Math.abs(c.z - (z + z2) / 2) < 3.5)) continue;
        if (onPlaza((z + z2) / 2, side * 11.7, 2)) continue;
        const pts = [z, z2].map((zz) => {
          const f = frameAt(zz);
          const P = (off: number, y: number): V3 => [f.x + f.nx * off * side, y, zz + f.nz * off * side];
          const yIn = Math.max(f.y + 0.16, ground(zz, side * 9.9) + 0.03);
          const yOut = ground(zz, side * 13.5) + 0.03;
          const yMid = Math.max((yIn + yOut) / 2, ground(zz, side * 11.7) + 0.03);
          return [P(9.9, yIn), P(11.7, yMid), P(13.5, yOut)];
        });
        const t0 = 0;
        const t1 = (z2 - z) / 3;
        upQuad(g, pts[0][0], pts[0][1], pts[1][1], pts[1][0], TILE.FORECOURT, 0, t0, 0.6, t1);
        upQuad(g, pts[0][1], pts[0][2], pts[1][2], pts[1][1], TILE.FORECOURT, 0.6, t0, 1, t1);
      }
    }
    // Tranchées d'accès au tunnel d'Ambohijatovo : talus parementés de moellons (10 → 14 m)
    if (S && line.id === 'ligne-119' && S.tunnelEnd > S.tunnelStart) {
      const cuts: [number, number][] = [
        [S.tunnelStart - 90, S.tunnelStart + 3],
        [S.tunnelEnd - 3, S.tunnelEnd + 90]
      ];
      for (const [c0, c1] of cuts) {
        const a0 = Math.max(za, c0);
        const a1 = Math.min(zb, c1);
        for (let z = a0; z < a1 - 0.01; z += STEP) {
          const z2 = Math.min(a1, z + STEP);
          for (const side of [-1, 1]) {
            const edge = [z, z2].map((zz) => {
              const f = frameAt(zz);
              const P = (off: number, y: number): V3 => [f.x + f.nx * off * side, y, zz + f.nz * off * side];
              return {
                lo: P(9.95, ground(zz, side * 9.95) + 0.1),
                hi: P(13.6, ground(zz, side * 14.05) + 0.3),
                h: ground(zz, side * 14) - f.y
              };
            });
            const hMax = Math.max(edge[0].h, edge[1].h);
            if (hMax < 0.8) continue;
            const slope = Math.hypot(3.65, hMax);
            const n = Math.max(1, Math.ceil(slope / 3));
            for (let k = 0; k < n; k++) {
              const t0 = k / n;
              const t1 = (k + 1) / n;
              upQuad(
                g,
                lerp3(edge[0].lo, edge[0].hi, t0),
                lerp3(edge[1].lo, edge[1].hi, t0),
                lerp3(edge[1].lo, edge[1].hi, t1),
                lerp3(edge[0].lo, edge[0].hi, t1),
                TILE.STONE,
                0,
                0,
                (z2 - z) / 3,
                slope / n / 3
              );
            }
          }
        }
      }
    }
    // Ruelles qui montent dans le quartier
    for (const c of cross) {
      if (c.z < za || c.z >= zb) continue;
      const half = 3.2;
      const offs: number[] = [];
      for (let o = 9.9; o < 72; o += 3) offs.push(o);
      for (let i = 0; i < offs.length - 1; i++) {
        const quadPts = [offs[i], offs[i + 1]].map((o) =>
          [-half, half].map((dzl) => {
            const zz = c.z + dzl;
            const f = frameAt(zz);
            const y = o < 10 ? f.y + 0.16 : ground(zz, c.side * o) + 0.06;
            return [f.x + f.nx * o * c.side, y, zz + f.nz * o * c.side] as V3;
          })
        );
        const t0 = (i % 2) * 0.5;
        upQuad(g, quadPts[0][0], quadPts[0][1], quadPts[1][1], quadPts[1][0], TILE.STREET, 0, t0, 1, t0 + 0.5);
      }
    }
  };

  // ------------------------------------------------------------ 5. Tronçons
  const chunkLots = new Map<number, { near: Lot[]; far: Lot[] }>();
  for (const lot of lots) {
    const k = Math.floor((lot.z + Z_ORIGIN) / CHUNK);
    let e = chunkLots.get(k);
    if (!e) chunkLots.set(k, (e = { near: [], far: [] }));
    (lot.far ? e.far : e.near).push(lot);
  }
  const built = new Map<number, THREE.Mesh[]>();

  const buildChunk = (k: number) => {
    const meshes: THREE.Mesh[] = [];
    const za = k * CHUNK - Z_ORIGIN;
    const zb = za + CHUNK;
    const zc = (za + zb) / 2;
    const cx = road.getRoadX(zc);
    const cy = road.getRoadY(zc);
    const e = chunkLots.get(k);
    const mk = (g: GeoBuf, shadow: boolean) => {
      if (g.empty) return;
      const mesh = new THREE.Mesh(g.build(), mat);
      mesh.position.set(g.cx, g.cy, g.cz);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
      meshes.push(mesh);
    };
    const near = new GeoBuf(cx, cy, zc);
    if (e) for (const lot of e.near) buildHouse(near, describe(lot));
    if (za < L + WORLD_Z_AFTER && zb > WORLD_Z0) buildGrounds(near, Math.max(za, WORLD_Z0 + 10), Math.min(zb, L + WORLD_Z_AFTER - 10));
    mk(near, opts.shadows);
    if (e && e.far.length) {
      const farG = new GeoBuf(cx, cy, zc);
      for (const lot of e.far) buildHouse(farG, describe(lot));
      mk(farG, false);
    }
    built.set(k, meshes);
  };

  const disposeChunk = (k: number) => {
    const meshes = built.get(k);
    if (!meshes) return;
    for (const m of meshes) {
      group.remove(m);
      m.geometry.dispose();
    }
    built.delete(k);
  };

  const update = (playerZ: number) => {
    const kMin = Math.floor((playerZ - BEHIND + Z_ORIGIN) / CHUNK);
    const kMax = Math.floor((playerZ + AHEAD + Z_ORIGIN) / CHUNK);
    for (const k of [...built.keys()]) if (k < kMin - 1 || k > kMax + 1) disposeChunk(k);
    const kHere = Math.floor((playerZ + Z_ORIGIN) / CHUNK);
    // Tronçons proches : tout de suite ; plus loin : un seul par image pour lisser la charge
    let budget = 1;
    const order: number[] = [];
    for (let k = kMin; k <= kMax; k++) order.push(k);
    order.sort((a, b) => Math.abs(a - kHere) - Math.abs(b - kHere));
    for (const k of order) {
      if (built.has(k)) continue;
      if (Math.abs(k - kHere) <= 1) buildChunk(k);
      else if (budget-- > 0) buildChunk(k);
    }
  };

  return {
    update,
    dispose() {
      for (const k of [...built.keys()]) disposeChunk(k);
      scene.remove(group);
    },
    houseCount: lots.length
  };
}

/** Construit immédiatement tous les tronçons visibles depuis z (chargement initial) */
export function primeCityStreamer(streamer: CityStreamer, z: number) {
  for (let i = 0; i < 12; i++) streamer.update(z);
}
