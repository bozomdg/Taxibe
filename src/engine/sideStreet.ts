/**
 * Décor d'une ruelle (phase 3) : chaussée pavée qui passe par-dessus le trottoir de la ligne, trottoirs,
 * placette de demi-tour et maisons des deux côtés. Le relief est aplani dessous et le bâti de la ligne
 * qui l'encombrait est retiré. Repère et profil : streets.ts.
 */
import * as THREE from 'three';
import { carveWhere } from './home';
import { BRICK_TINTS, instantiateArchetypes, tranoGasyArchetype, type Archetype, type Placement } from './malagasyArchitecture';
import type { WalkZone } from './onFoot';
import { matGranite, matPlain, matRoad } from './pbrMaterials';
import { STREET, streetHeight, streetToWorld, worldToStreet, type SideStreet } from './streets';
import type { RoadQuery } from './vehiclePhysics';

export interface SideStreetDecor {
  group: THREE.Group;
  /** où l'on marche à pied : la ruelle et sa placette */
  zone: WalkZone;
  /** sol sous un piéton dans la ruelle (chaussée, trottoir ou cour en contrebas) */
  groundAt: (x: number, z: number) => number;
}

/** hauteur des trottoirs au-dessus du pavé */
const CURB = 0.14;

/** Relief aplani 0,15 m sous la ruelle, sa placette et ses cours (rangées de la grille à moins de 13 m de l'axe). */
function flattenUnder(mesh: THREE.Mesh, st: SideStreet): void {
  const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const last = STREET.columns[STREET.columns.length - 1];
  for (let i = 0; i < pos.count; i++) {
    const p = worldToStreet(st, pos.getX(i), pos.getZ(i));
    if (p.s > STREET.flatTo + 1 && p.s < last + 1 && Math.abs(p.l) < 13) pos.setY(i, streetHeight(st, p.s) - 0.15);
  }
  pos.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  mesh.geometry.computeBoundingBox();
  mesh.geometry.computeBoundingSphere();
}

export function buildSideStreet(scene: THREE.Scene, road: RoadQuery, st: SideStreet, roadHex: string): SideStreetDecor {
  const R = STREET.placetteR;
  const end = STREET.placetteS + R;
  const terrain = scene.getObjectByName('terrain');
  if (terrain instanceof THREE.Mesh) flattenUnder(terrain, st);
  // bâti de la ligne posé sur la ruelle et ses maisons ; à l'entrée, seulement l'embouchure
  // (les murs de soutènement, longs de 14 m, sont retirés jusqu'à 14 m de l'axe)
  carveWhere(
    scene,
    (x, z) => {
      const p = worldToStreet(st, x, z);
      return p.s > 5.5 && p.s < end + 3 && Math.abs(p.l) < (p.s < 12 ? 14 : 27);
    },
    40
  );

  const group = new THREE.Group();
  group.name = `ruelle-${st.id}`;
  const y0 = st.py[0];
  /** hauteur dessinée : à l'embouchure le pavé épouse la chaussée de la ligne, puis suit le profil */
  const h = (s: number, l: number) => {
    let y = streetHeight(st, s) + STREET.lift;
    if (s < STREET.rampTo) {
      const t = Math.max(0, (s - STREET.rampFrom) / (STREET.rampTo - STREET.rampFrom));
      y += (road.getRoadY(streetToWorld(st, s, l).z) - y0) * (1 - t * t * (3 - 2 * t));
    }
    return y;
  };
  const steps: number[] = [];
  for (let s = STREET.rampFrom; s < STREET.rampTo; s += 0.33) steps.push(s);
  for (let s = STREET.rampTo; s < STREET.placetteS; s += 1.5) steps.push(s);

  /** bande de `from` à `to` entre les écarts l1 > l2 (normales vers le haut), dy au-dessus du pavé */
  const strip = (from: number, to: number, l1: number, l2: number, dy1: number, dy2: number, mat: THREE.Material, tile: number) => {
    const ss = [from, ...steps.filter((s) => s > from && s < to), to];
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const w = Math.hypot(l1 - l2, dy1 - dy2) / tile;
    ss.forEach((s, i) => {
      const a = streetToWorld(st, s, l1);
      const b = streetToWorld(st, s, l2);
      pos.push(a.x, h(s, l1) + dy1, a.z, b.x, h(s, l2) + dy2, b.z);
      uv.push(0, s / tile, w, s / tile);
      if (i + 1 < ss.length) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    group.add(m);
  };

  // pavés (texture de la chaussée de la ligne, 12,4 m par motif, sans la poussière de ses bords qui
  // rayait la placette), devant la chaussée de la ligne à l'embouchure
  const cobble = matRoad(roadHex, true, false).clone();
  cobble.polygonOffset = true;
  cobble.polygonOffsetFactor = -2;
  const kerb = matPlain(0x6e5e4e, 0.95, 0, { side: THREE.DoubleSide });
  const walkTo = STREET.placetteS - 8.5;
  strip(STREET.rampFrom, STREET.placetteS, STREET.half, -STREET.half, 0, 0, cobble, 12.4);
  for (const sgn of [1, -1]) {
    const inner = sgn * STREET.half;
    const outer = sgn * STREET.walkHalf;
    strip(STREET.flatTo, walkTo, Math.max(inner, outer), Math.min(inner, outer), CURB, CURB, matGranite(), 1.2);
    strip(STREET.flatTo, walkTo, inner, inner, 0, CURB, kerb, 1);
    strip(STREET.flatTo, walkTo, outer, outer, CURB, -0.3, kerb, 1);
  }

  // placette : disque pavé qui suit la pente
  {
    const seg = 40;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const c = streetToWorld(st, STREET.placetteS, 0);
    pos.push(c.x, h(STREET.placetteS, 0), c.z);
    uv.push(0, STREET.placetteS / 12.4);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const s = STREET.placetteS + Math.cos(a) * R;
      const l = Math.sin(a) * R;
      const w = streetToWorld(st, s, l);
      pos.push(w.x, h(s, l), w.z);
      uv.push(l / 12.4, s / 12.4);
      if (i < seg) idx.push(0, i + 1, i + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, cobble);
    m.receiveShadow = true;
    group.add(m);
  }

  // maisons en brique façon trano gasy, façade sur la ruelle (+Z local tourné vers l'axe)
  const placements = new Map<Archetype, Placement[]>();
  let idx = st.id * 31 + Math.round(st.zJ / 6);
  const add = (s: number, l: number, yaw: number, arch: Archetype) => {
    const w = streetToWorld(st, s, l);
    const list = placements.get(arch) ?? [];
    list.push({ x: w.x, y: streetHeight(st, s) - 0.3, z: w.z, yaw, tints: { brick: BRICK_TINTS[idx % BRICK_TINTS.length] } });
    placements.set(arch, list);
    idx++;
  };
  for (const sgn of [1, -1]) {
    const face = st.yaw - (sgn * Math.PI) / 2;
    for (let s = 15; ; ) {
      const arch = tranoGasyArchetype(idx);
      if (s + 2 * arch.halfWidth > STREET.placetteS - R - 1) break;
      add(s + arch.halfWidth, sgn * (STREET.lotFrom + arch.halfDepth), face, arch);
      s += 2 * arch.halfWidth + 2.4;
    }
    const arch = tranoGasyArchetype(idx);
    add(STREET.placetteS, sgn * (R + 1.2 + arch.halfDepth), face, arch);
  }
  for (const l of [-6, 6]) {
    const arch = tranoGasyArchetype(idx);
    add(end + 1.2 + arch.halfDepth, l, st.yaw + Math.PI, arch);
  }
  // shortcut: une dizaine de maisons toujours affichées (pas de découpage par tronçons), à découper si l'on ajoute beaucoup de ruelles.
  instantiateArchetypes(group, [...placements].map(([arch, list]) => ({ arch, placements: list })), { chunk: 1e6, viewDistance: 1e9 });
  scene.add(group);

  return {
    group,
    zone: {
      x: st.x0,
      z: st.z0,
      yaw: Math.atan2(road.getRoadSlopeX(st.zJ), 1),
      side: st.side,
      near: 6.9,
      far: end,
      halfLen: R
    },
    groundAt: (x, z) => {
      const p = worldToStreet(st, x, z);
      const s = Math.max(STREET.rampFrom, p.s);
      const onPlacette = Math.hypot(p.s - STREET.placetteS, p.l) < R;
      const a = Math.abs(p.l);
      if (onPlacette || a <= STREET.half || s < STREET.flatTo) return h(s, 0);
      return a <= STREET.walkHalf && s < walkTo ? h(s, 0) + CURB : streetHeight(st, s) - 0.15;
    }
  };
}
