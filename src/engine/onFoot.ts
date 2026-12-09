/**
 * Le chauffeur à pied (sortie du taxi-be, façon My Summer Car) : marche en vue subjective
 * dans la rue de la ligne, entre les façades, sans traverser le taxi-be ; on peut aussi entrer
 * dans une parcelle hors de la rue (la cour et la maison, src/engine/home.ts) dont les murs
 * arrêtent le pas ; les voitures qui roulent le renversent. Logique pure, testée par
 * tools/survivalCheck.ts.
 */
import type { RoadQuery } from './vehiclePhysics';

export const WALK = {
  /** m/s au pas, et en courant (Maj) */
  speed: 1.5,
  runSpeed: 4.0,
  eyeHeight: 1.62,
  /** rad/s aux flèches gauche/droite */
  turnRate: 2.0,
  /** rad par pixel de souris */
  lookSensitivity: 0.0022,
  /** demi-largeur marchable : les façades commencent à 7,6 m de l'axe (clearRoadsideObjects) */
  corridor: 7.0,
  tunnelCorridor: 4.4,
  /** marge autour de la caisse du taxi-be */
  busPad: 0.35,
  /** rayon du chauffeur contre les murs d'une maison */
  wallPad: 0.25,
  /** portée des interactions (m) */
  doorReach: 2.6,
  shopReach: 2.4,
  pumpReach: 2.2,
  /** distance pompe ↔ taxi-be que le tuyau autorise */
  pumpHose: 12,
  jerrycanReach: 4.0,
  /** on ne saute pas d'un taxi-be lancé */
  maxExitKmh: 6
} as const;

export interface Walker {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  /** phase du balancement de la tête */
  bob: number;
}

export interface BusBox {
  x: number;
  z: number;
  yaw: number;
  halfLen: number;
  halfWid: number;
}

export interface FootInput {
  /** -1..1 : reculer / avancer */
  forward: number;
  /** -1..1 : pas à gauche / à droite */
  strafe: number;
  /** -1..1 : tourner à droite / à gauche (flèches) */
  turn: number;
  run: boolean;
}

/**
 * Parcelle hors de la rue où l'on peut marcher : un rectangle dans le repère de la route
 * pris au droit de la parcelle (a : distance à l'axe côté `side`, l : le long de la route).
 */
export interface WalkZone {
  /** point de l'axe de la route au droit de la parcelle, et cap de la route */
  x: number;
  z: number;
  yaw: number;
  side: -1 | 1;
  /** de near (bord du trottoir marchable) à far (fond de la parcelle) */
  near: number;
  far: number;
  halfLen: number;
}

export interface WalkBounds {
  zMin: number;
  zMax: number;
  tunnel: [number, number] | null;
  zones?: WalkZone[];
  /** murs et meubles (boîtes orientées, comme la caisse du taxi-be) */
  walls?: BusBox[];
}

/** (a, l) d'un point dans le repère d'une parcelle. */
export function zoneLocal(p: { x: number; z: number }, zn: WalkZone): { a: number; l: number } {
  const dx = p.x - zn.x;
  const dz = p.z - zn.z;
  const c = Math.cos(zn.yaw);
  const s = Math.sin(zn.yaw);
  return { a: zn.side * (dx * c - dz * s), l: dx * s + dz * c };
}

/** Le point est-il dans la parcelle (au-delà du trottoir) ? */
export function inZone(p: { x: number; z: number }, zn: WalkZone): boolean {
  const { a, l } = zoneLocal(p, zn);
  return a > zn.near && a <= zn.far && Math.abs(l) <= zn.halfLen;
}

/** Ramène dans la parcelle par le fond et les côtés ; le côté rue reste ouvert. */
function clampToZone(p: { x: number; z: number }, zn: WalkZone): void {
  const r = zoneLocal(p, zn);
  const a = Math.min(r.a, zn.far);
  const l = Math.min(zn.halfLen, Math.max(-zn.halfLen, r.l));
  const lx = zn.side * a;
  const c = Math.cos(zn.yaw);
  const s = Math.sin(zn.yaw);
  p.x = zn.x + lx * c + l * s;
  p.z = zn.z - lx * s + l * c;
}

/** Repousse un point hors de la caisse orientée du taxi-be ; vrai s'il était dedans. */
export function pushOutOfBox(p: { x: number; z: number }, b: BusBox, pad: number = WALK.busPad): boolean {
  const dx = p.x - b.x;
  const dz = p.z - b.z;
  const s = Math.sin(b.yaw);
  const c = Math.cos(b.yaw);
  const lz = dx * s + dz * c; // le long du taxi-be
  const lx = dx * c - dz * s; // en travers
  const hx = b.halfWid + pad;
  const hz = b.halfLen + pad;
  if (Math.abs(lx) >= hx || Math.abs(lz) >= hz) return false;
  let nx = lx;
  let nz = lz;
  // sortie par la face la plus proche
  if (hx - Math.abs(lx) < hz - Math.abs(lz)) nx = (lx < 0 ? -1 : 1) * hx;
  else nz = (lz < 0 ? -1 : 1) * hz;
  p.x = b.x + nx * c + nz * s;
  p.z = b.z - nx * s + nz * c;
  return true;
}

/** Un pas de marche : déplacement, bornes de la rue (ou de la parcelle), murs, collision avec le taxi-be. */
export function walkStep(w: Walker, input: FootInput, dt: number, road: RoadQuery, bounds: WalkBounds, bus: BusBox): void {
  const from = { x: w.x, z: w.z };
  w.yaw += input.turn * WALK.turnRate * dt;
  const fx = Math.sin(w.yaw);
  const fz = Math.cos(w.yaw);
  // droite du regard = (-cos, sin) : yaw croissant tourne vers la gauche (+x quand on regarde +z)
  let mx = input.forward * fx - input.strafe * fz;
  let mz = input.forward * fz + input.strafe * fx;
  const len = Math.hypot(mx, mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }
  const speed = input.run ? WALK.runSpeed : WALK.speed;
  w.x += mx * speed * dt;
  w.z += mz * speed * dt;
  if (len > 0.01) w.bob += speed * dt * 4.2;

  w.z = Math.min(bounds.zMax, Math.max(bounds.zMin, w.z));
  const zones = bounds.zones ?? [];
  if (!zones.some((zn) => inZone(w, zn))) {
    // sorti d'une parcelle par le fond ou un côté : on y reste ; sinon, la rue entre les façades
    const was = zones.find((zn) => inZone(from, zn));
    if (was) clampToZone(w, was);
    else {
      const inTunnel = bounds.tunnel !== null && w.z > bounds.tunnel[0] && w.z < bounds.tunnel[1];
      const half = inTunnel ? WALK.tunnelCorridor : WALK.corridor;
      const cx = road.getRoadX(w.z);
      w.x = Math.min(cx + half, Math.max(cx - half, w.x));
    }
  }
  for (const b of bounds.walls ?? []) pushOutOfBox(w, b, WALK.wallPad);
  pushOutOfBox(w, bus);
}

/**
 * Une voiture qui roule touche-t-elle le piéton ? (dir : sens de marche le long de z ;
 * front/back : longueurs devant et derrière son centre.)
 */
export function carHitsWalker(
  px: number,
  pz: number,
  carX: number,
  carZ: number,
  dir: 1 | -1,
  front: number,
  back: number,
  halfWidth: number,
  speed: number
): boolean {
  if (Math.abs(speed) < 1.5) return false;
  const ahead = (pz - carZ) * dir;
  if (ahead > front + 0.25 || ahead < -back - 0.25) return false;
  return Math.abs(px - carX) < halfWidth + 0.25;
}
