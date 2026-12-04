import * as THREE from 'three';

/** Point dans un anneau aplati [x0, z0, x1, z1, ...] (règle pair-impair) */
export function pointInFlatRing(x: number, z: number, ring: ArrayLike<number>): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = ring[i];
    const zi = ring[i + 1];
    const xj = ring[j];
    const zj = ring[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Aire signée (shoelace) d'un anneau aplati, x et z pris comme x et y mathématiques */
export function flatRingArea(ring: ArrayLike<number>): number {
  let a = 0;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    a += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  }
  return a / 2;
}

/** Petit générateur pseudo-aléatoire déterministe (mulberry32) */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Accumulation de géométrie
// ---------------------------------------------------------------------------
export class MeshAccumulator {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  vertex(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    color?: THREE.Color
  ): number {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    if (color) this.colors.push(color.r, color.g, color.b);
    return this.positions.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  /**
   * Triangle à facette plane. `facing` donne le côté visible attendu : le triangle est
   * retourné si sa normale n'y pointe pas.
   */
  flatTri(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    facing: THREE.Vector3,
    color: THREE.Color,
    uvScale = 0
  ): void {
    const ab = _v1.subVectors(b, a);
    const ac = _v2.subVectors(c, a);
    const n = _v3.crossVectors(ab, ac);
    if (n.lengthSq() < 1e-10) return;
    n.normalize();
    let p1 = b;
    let p2 = c;
    if (n.dot(facing) < 0) {
      n.negate();
      p1 = c;
      p2 = b;
    }
    const s = uvScale;
    const i0 = this.vertex(a.x, a.y, a.z, n.x, n.y, n.z, a.x * s, a.z * s, color);
    const i1 = this.vertex(p1.x, p1.y, p1.z, n.x, n.y, n.z, p1.x * s, p1.z * s, color);
    const i2 = this.vertex(p2.x, p2.y, p2.z, n.x, n.y, n.z, p2.x * s, p2.z * s, color);
    this.tri(i0, i1, i2);
  }

  toGeometry(computeNormals = false): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    if (this.colors.length) geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.setIndex(this.indices);
    if (computeNormals) geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

/**
 * Regroupe la géométrie par tuiles carrées (frustum culling efficace) et par matériau.
 */
export class ChunkedAccumulator {
  private chunks = new Map<string, { key: string; acc: MeshAccumulator }>();
  private full: { key: string; acc: MeshAccumulator }[] = [];
  constructor(private readonly chunkSize: number) {}

  get(x: number, z: number, materialKey: string): MeshAccumulator {
    const cx = Math.floor(x / this.chunkSize);
    const cz = Math.floor(z / this.chunkSize);
    const id = `${cx}:${cz}:${materialKey}`;
    let entry = this.chunks.get(id);
    // Tuile pleine : on en ouvre une nouvelle pour garder des tampons raisonnables
    if (!entry || entry.acc.vertexCount > 400000) {
      if (entry) this.full.push(entry);
      entry = { key: materialKey, acc: new MeshAccumulator() };
      this.chunks.set(id, entry);
    }
    return entry.acc;
  }

  build(
    materials: Record<string, THREE.Material>,
    target: THREE.Object3D,
    options: { castShadow?: boolean; receiveShadow?: boolean; computeNormals?: boolean; renderOrder?: number } = {}
  ): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    for (const { key, acc } of [...this.full, ...this.chunks.values()]) {
      if (!acc.indices.length) continue;
      const mesh = new THREE.Mesh(acc.toGeometry(options.computeNormals), materials[key]);
      mesh.castShadow = options.castShadow ?? false;
      mesh.receiveShadow = options.receiveShadow ?? true;
      if (options.renderOrder !== undefined) mesh.renderOrder = options.renderOrder;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      target.add(mesh);
      meshes.push(mesh);
    }
    this.chunks.clear();
    this.full = [];
    return meshes;
  }
}

// ---------------------------------------------------------------------------
// Rubans drapés sur le relief (routes, rails, cours d'eau)
// ---------------------------------------------------------------------------
export interface RibbonOptions {
  width: number;
  /** Décalage vertical au-dessus du sol */
  lift: number;
  /** Mètres par répétition de texture (0 = UV 0..1 en travers) */
  texScale: number;
  /** Pas de densification (m) */
  maxStep?: number;
  /** Ajoute un disque aux extrémités pour boucher les carrefours */
  caps?: boolean;
}

/** Densifie une polyligne aplatie pour qu'elle épouse le relief */
export function densify(flat: ArrayLike<number>, maxStep: number): number[] {
  const out: number[] = [flat[0], flat[1]];
  for (let k = 2; k < flat.length; k += 2) {
    const ax = flat[k - 2];
    const az = flat[k - 1];
    const bx = flat[k];
    const bz = flat[k + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    const n = Math.max(1, Math.ceil(len / maxStep));
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      out.push(ax + (bx - ax) * t, az + (bz - az) * t);
    }
  }
  return out;
}

export function addRibbon(
  acc: ChunkedAccumulator,
  materialKey: string,
  flat: ArrayLike<number>,
  heightAt: (x: number, z: number) => number,
  opts: RibbonOptions
): void {
  const pts = densify(flat, opts.maxStep ?? 4);
  const n = pts.length / 2;
  if (n < 2) return;
  const half = opts.width / 2;
  // Une seule tuile par ruban : on prend son milieu
  const mid = Math.floor(n / 2) * 2;
  const target = acc.get(pts[mid], pts[mid + 1], materialKey);

  let dist = 0;
  let prevIdx = -1;
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2];
    const z = pts[i * 2 + 1];
    // Tangente moyenne (onglet) bornée pour les virages serrés
    const pi = Math.max(0, i - 1);
    const ni = Math.min(n - 1, i + 1);
    let tx0 = x - pts[pi * 2];
    let tz0 = z - pts[pi * 2 + 1];
    let tx1 = pts[ni * 2] - x;
    let tz1 = pts[ni * 2 + 1] - z;
    const l0 = Math.hypot(tx0, tz0) || 1;
    const l1 = Math.hypot(tx1, tz1) || 1;
    tx0 /= l0;
    tz0 /= l0;
    tx1 /= l1;
    tz1 /= l1;
    if (i === 0) {
      tx0 = tx1;
      tz0 = tz1;
    }
    if (i === n - 1) {
      tx1 = tx0;
      tz1 = tz0;
    }
    let tx = tx0 + tx1;
    let tz = tz0 + tz1;
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-4) {
      tx = tx1;
      tz = tz1;
    } else {
      tx /= tl;
      tz /= tl;
    }
    const cosHalf = Math.max(0.45, tx * tx1 + tz * tz1);
    const m = half / cosHalf;
    // Normale gauche (vers +x quand on regarde vers +z)
    const nx = tz;
    const nz = -tx;
    const lx = x + nx * m;
    const lz = z + nz * m;
    const rx = x - nx * m;
    const rz = z - nz * m;
    if (i > 0) dist += Math.hypot(x - pts[(i - 1) * 2], z - pts[(i - 1) * 2 + 1]);
    const v = opts.texScale > 0 ? dist / opts.texScale : dist / Math.max(1, opts.width);
    const uL = opts.texScale > 0 ? -half / opts.texScale : 0;
    const uR = opts.texScale > 0 ? half / opts.texScale : 1;
    const il = target.vertex(lx, heightAt(lx, lz) + opts.lift, lz, 0, 1, 0, uL, v);
    const ir = target.vertex(rx, heightAt(rx, rz) + opts.lift, rz, 0, 1, 0, uR, v);
    if (prevIdx >= 0) {
      // Quad (prevL, prevR, L, R), faces orientées vers +y
      target.tri(prevIdx, prevIdx + 1, il);
      target.tri(prevIdx + 1, ir, il);
    }
    prevIdx = il;
  }

  if (opts.caps && opts.width >= 2.5) {
    addDisc(target, pts[0], pts[1], half, heightAt, opts.lift, opts.texScale);
    addDisc(target, pts[(n - 1) * 2], pts[(n - 1) * 2 + 1], half, heightAt, opts.lift, opts.texScale);
  }
}

function addDisc(
  target: MeshAccumulator,
  cx: number,
  cz: number,
  r: number,
  heightAt: (x: number, z: number) => number,
  lift: number,
  texScale: number
): void {
  const segs = 12;
  const s = texScale > 0 ? 1 / texScale : 0;
  const center = target.vertex(cx, heightAt(cx, cz) + lift, cz, 0, 1, 0, 0, cz * s);
  for (let k = 0; k <= segs; k++) {
    const a = (k / segs) * Math.PI * 2;
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    target.vertex(x, heightAt(x, z) + lift, z, 0, 1, 0, (x - cx) * s, z * s);
  }
  for (let k = 0; k < segs; k++) {
    // Sens horaire vu du dessus en (x, z) = face vers +y
    target.tri(center, center + 2 + k, center + 1 + k);
  }
}

// ---------------------------------------------------------------------------
// Index spatiaux
// ---------------------------------------------------------------------------
interface PolyEntry {
  ring: Float64Array;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface CollisionResult {
  x: number;
  z: number;
  nx: number;
  nz: number;
  hit: boolean;
}

/** Obstacles polygonaux (bâtiments, plans d'eau) sur une grille de cellules */
export class PolygonIndex {
  private polys: PolyEntry[] = [];
  private cells = new Map<number, number[]>();
  private stamp: Uint32Array = new Uint32Array(0);
  private stampId = 1;

  constructor(private readonly cellSize = 16) {}

  private key(ix: number, iz: number): number {
    return (ix + 4096) * 8192 + (iz + 4096);
  }

  add(ring: ArrayLike<number>): void {
    const r = Float64Array.from(ring);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k < r.length; k += 2) {
      minX = Math.min(minX, r[k]);
      maxX = Math.max(maxX, r[k]);
      minZ = Math.min(minZ, r[k + 1]);
      maxZ = Math.max(maxZ, r[k + 1]);
    }
    const id = this.polys.length;
    this.polys.push({ ring: r, minX, maxX, minZ, maxZ });
    const cs = this.cellSize;
    for (let ix = Math.floor(minX / cs); ix <= Math.floor(maxX / cs); ix++) {
      for (let iz = Math.floor(minZ / cs); iz <= Math.floor(maxZ / cs); iz++) {
        const k = this.key(ix, iz);
        let list = this.cells.get(k);
        if (!list) {
          list = [];
          this.cells.set(k, list);
        }
        list.push(id);
      }
    }
  }

  /** Vrai si le point est à l'intérieur d'un obstacle (avec une marge) */
  isBlocked(x: number, z: number, margin = 0): boolean {
    return this.pushCircle(x, z, Math.max(0.01, margin)).hit;
  }

  /** Repousse un cercle hors des obstacles ; renvoie la position corrigée et la normale moyenne */
  pushCircle(x: number, z: number, r: number): CollisionResult {
    const cs = this.cellSize;
    if (this.stamp.length < this.polys.length) this.stamp = new Uint32Array(this.polys.length + 64);
    const stampId = ++this.stampId;
    let px = x;
    let pz = z;
    let nxSum = 0;
    let nzSum = 0;
    let hit = false;
    for (let ix = Math.floor((x - r) / cs); ix <= Math.floor((x + r) / cs); ix++) {
      for (let iz = Math.floor((z - r) / cs); iz <= Math.floor((z + r) / cs); iz++) {
        const list = this.cells.get(this.key(ix, iz));
        if (!list) continue;
        for (const id of list) {
          if (this.stamp[id] === stampId) continue;
          this.stamp[id] = stampId;
          const p = this.polys[id];
          if (px + r < p.minX || px - r > p.maxX || pz + r < p.minZ || pz - r > p.maxZ) continue;
          const ring = p.ring;
          // Point le plus proche sur le contour
          let best = Infinity;
          let cx = 0;
          let cz = 0;
          for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
            const ax = ring[j];
            const az = ring[j + 1];
            const bx = ring[i];
            const bz = ring[i + 1];
            const dx = bx - ax;
            const dz = bz - az;
            const len2 = dx * dx + dz * dz || 1e-9;
            const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
            const qx = ax + dx * t;
            const qz = az + dz * t;
            const d2 = (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
            if (d2 < best) {
              best = d2;
              cx = qx;
              cz = qz;
            }
          }
          const d = Math.sqrt(best);
          const inside = pointInFlatRing(px, pz, ring);
          if (!inside && d >= r) continue;
          let nx: number;
          let nz: number;
          if (inside) {
            nx = d > 1e-6 ? (cx - px) / d : 1;
            nz = d > 1e-6 ? (cz - pz) / d : 0;
            px = cx + nx * r;
            pz = cz + nz * r;
          } else {
            nx = (px - cx) / (d || 1);
            nz = (pz - cz) / (d || 1);
            px = cx + nx * r;
            pz = cz + nz * r;
          }
          nxSum += nx;
          nzSum += nz;
          hit = true;
        }
      }
    }
    const nl = Math.hypot(nxSum, nzSum) || 1;
    return { x: px, z: pz, nx: nxSum / nl, nz: nzSum / nl, hit };
  }
}

export interface SegmentHit<T> {
  item: T;
  dist: number;
  /** Point projeté sur le segment */
  x: number;
  z: number;
  /** Direction du segment */
  dx: number;
  dz: number;
}

/** Segments de polylignes (routes) indexés pour trouver la rue sous le véhicule */
export class SegmentIndex<T> {
  private segs: { ax: number; az: number; bx: number; bz: number; reach: number; item: T }[] = [];
  private cells = new Map<number, number[]>();

  constructor(private readonly cellSize = 24) {}

  private key(ix: number, iz: number): number {
    return (ix + 4096) * 8192 + (iz + 4096);
  }

  addPolyline(flat: ArrayLike<number>, reach: number, item: T): void {
    const cs = this.cellSize;
    for (let k = 2; k < flat.length; k += 2) {
      const ax = flat[k - 2];
      const az = flat[k - 1];
      const bx = flat[k];
      const bz = flat[k + 1];
      const id = this.segs.length;
      this.segs.push({ ax, az, bx, bz, reach, item });
      const minX = Math.min(ax, bx) - reach;
      const maxX = Math.max(ax, bx) + reach;
      const minZ = Math.min(az, bz) - reach;
      const maxZ = Math.max(az, bz) + reach;
      for (let ix = Math.floor(minX / cs); ix <= Math.floor(maxX / cs); ix++) {
        for (let iz = Math.floor(minZ / cs); iz <= Math.floor(maxZ / cs); iz++) {
          const kk = this.key(ix, iz);
          let list = this.cells.get(kk);
          if (!list) {
            list = [];
            this.cells.set(kk, list);
          }
          list.push(id);
        }
      }
    }
  }

  private project(id: number, x: number, z: number): SegmentHit<T> {
    const s = this.segs[id];
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const len2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2));
    const qx = s.ax + dx * t;
    const qz = s.az + dz * t;
    const len = Math.sqrt(len2);
    return { item: s.item, dist: Math.hypot(x - qx, z - qz), x: qx, z: qz, dx: dx / len, dz: dz / len };
  }

  /** Segment le plus proche dont la portée (demi-largeur + marge) couvre le point */
  query(x: number, z: number, filter?: (item: T) => boolean): SegmentHit<T> | null {
    const list = this.cells.get(this.key(Math.floor(x / this.cellSize), Math.floor(z / this.cellSize)));
    if (!list) return null;
    let best: SegmentHit<T> | null = null;
    for (const id of list) {
      const s = this.segs[id];
      if (filter && !filter(s.item)) continue;
      const hit = this.project(id, x, z);
      if (hit.dist <= s.reach && (!best || hit.dist < best.dist)) best = hit;
    }
    return best;
  }

  /** Recherche exhaustive (téléportation, point de départ) */
  nearest(x: number, z: number, filter?: (item: T) => boolean): SegmentHit<T> | null {
    let best: SegmentHit<T> | null = null;
    for (let id = 0; id < this.segs.length; id++) {
      if (filter && !filter(this.segs[id].item)) continue;
      const hit = this.project(id, x, z);
      if (!best || hit.dist < best.dist) best = hit;
    }
    return best;
  }
}
