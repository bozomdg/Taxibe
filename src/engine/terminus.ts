import type { RoadQuery } from './vehiclePhysics';

/**
 * Gares routières des terminus : au bout de chaque ligne la route continue tout droit
 * (alignée sur l'axe z, à plat) jusqu'à un rond-point que le taxibe contourne vraiment
 * pour repartir dans l'autre sens. Une aire de stationnement longe la voie d'accès devant
 * le bâtiment de la gare. Géométrie partagée par la physique, le décor et le trafic.
 *
 * Repère « d'arrivée » d'un terminus : q le long de la voie d'accès (négatif avant le
 * centre du rond-point), p vers la droite du taxibe qui arrive.
 */

/** Distance entre l'arrêt terminus et le bord extérieur du rond-point (m) */
export const T_APPROACH = 30;
/** Îlot central (bordure) */
export const RING_IN = 6.5;
/** Bord extérieur de la chaussée de l'anneau */
export const RING_OUT = 16.5;
/** Trajectoire des voitures du trafic dans l'anneau */
export const RING_MID = 11.3;
/** Trottoir circulaire autour de l'anneau */
export const RING_WALK = 20.5;
/** Aire de la gare (à droite en arrivant) : bornes de la zone praticable pour le centre du bus */
export const APRON_P0 = 6.2;
export const APRON_P1 = 20.5;
export const APRON_Q0 = -41;
export const APRON_Q1 = -20;
/** Emprise pavée de l'aire (bordure côté quai en p = APRON_EDGE) */
export const APRON_EDGE = 22.2;
export const APRON_QA = -43.5;
export const APRON_QB = -17.5;
/** Place de la gare : disque autour du rond-point + bande gare/parking de part et d'autre */
export const PLAZA_R = 27;
const PLAZA_P = 40;
const PLAZA_QA = -50;
const PLAZA_QB = -14;
/** Le monde (route, terrain, décor) s'étend de WORLD_Z0 à L + WORLD_Z_AFTER */
export const WORLD_Z0 = -900;
export const WORLD_Z_AFTER = 900;
/** Demi-largeur praticable de la voie d'accès (centre du bus), comme sur la route */
export const LANE_LIMIT = 6.2;
/** Route droite (décor) au-delà de chaque terminus */
export const T_STRAIGHT = 700;
/** Longueur de raccord où le cap de la route s'annule avant un terminus */
const TAPER = 110;
/** Centre du bus : marge à l'îlot et au bord extérieur */
const RING_MIN_C = RING_IN + 1.5;
const RING_MAX_C = RING_OUT - 1.3;
/** Fin de la voie d'accès (côté anneau) : recouvre l'anneau pour une jonction continue */
const ACCESS_Q1 = -12.6;
/** Début de la zone de manœuvre (avant la gare) */
const ZONE_Q0 = -(T_APPROACH + RING_OUT) - 3;

export interface Terminus {
  kind: 'start' | 'end';
  /** Longueur de la ligne (m) */
  L: number;
  /** Sens de marche du taxibe qui arrive (end : +1, start : −1) */
  arriveDir: 1 | -1;
  cx: number;
  cz: number;
  y: number;
}

const smooth01 = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Route raccordée aux terminus : sur les TAPER derniers mètres le cap s'annule, puis la
 * route file tout droit (x constant, à plat) sur T_STRAIGHT m de chaque côté.
 */
export function withTermini(base: RoadQuery, L: number): RoadQuery {
  // x = x_base + G(L/2) − G(z), avec G(z) = ∫₀ᶻ pente·(1 − w) : la pente devient pente·w
  // et, entre les deux raccords (w = 1), la route reste exactement celle d'avant.
  const STEP = 1;
  const n = Math.ceil(L / STEP);
  const w = (z: number) => smooth01(0, TAPER, z) * smooth01(0, TAPER, L - z);
  const G = new Float64Array(n + 1);
  const ss = new Float64Array(n + 1);
  let gPrev = base.getRoadSlopeX(0) * (1 - w(0));
  ss[0] = base.getRoadSlopeX(0) * w(0);
  for (let i = 1; i <= n; i++) {
    const z = Math.min(L, i * STEP);
    const s = base.getRoadSlopeX(z);
    const g = s * (1 - w(z));
    G[i] = G[i - 1] + (gPrev + g) * 0.5 * (z - Math.min(L, (i - 1) * STEP));
    ss[i] = s * w(z);
    gPrev = g;
  }
  const at = (arr: Float64Array, z: number) => {
    const p = Math.min(n, Math.max(0, z / STEP));
    const i = Math.min(n - 1, Math.floor(p));
    return arr[i] + (arr[i + 1] - arr[i]) * (p - i);
  };
  const gMid = at(G, L * 0.5);
  const xAt = (z: number) => base.getRoadX(z) + gMid - at(G, z);
  const x0 = xAt(0);
  const xL = xAt(L);
  const y0 = base.getRoadY(0);
  const yL = base.getRoadY(L);
  // Altitude : raccord à plat sur 40 m avant chaque terminus, puis plate au-delà
  const roadY = (z: number) => {
    if (z <= 0) return y0;
    if (z >= L) return yL;
    const y = base.getRoadY(z);
    const a = 1 - smooth01(0, 40, z);
    const b = smooth01(L - 40, L, z);
    return y + (y0 - y) * a + (yL - y) * b;
  };
  const slope = (z: number) => (z <= 0 || z >= L ? 0 : at(ss, z));
  const out: RoadWithTermini = {
    getRoadX: (z: number) => (z <= 0 ? x0 : z >= L ? xL : xAt(z)),
    getRoadY: roadY,
    getRoadSlopeX: slope,
    getRoadCurvature: (z: number) => (Math.atan2(slope(z + 1.5), 1) - Math.atan2(slope(z - 1.5), 1)) / 3,
    termini: []
  };
  out.termini = makeTermini(out, L);
  return out;
}

/** Route raccordée aux gares : les gares voyagent avec elle (décor, relief, physique) */
export interface RoadWithTermini extends RoadQuery {
  termini: Terminus[];
}

/** Gares d'une route passée par withTermini ([départ, arrivée]), sinon undefined */
export function roadTermini(road: RoadQuery | undefined): Terminus[] | undefined {
  return (road as Partial<RoadWithTermini> | undefined)?.termini;
}

export function makeTermini(road: RoadQuery, L: number): Terminus[] {
  const c = T_APPROACH + RING_OUT;
  return [
    { kind: 'start', L, arriveDir: -1, cx: road.getRoadX(-c), cz: -c, y: road.getRoadY(-c) },
    { kind: 'end', L, arriveDir: 1, cx: road.getRoadX(L + c), cz: L + c, y: road.getRoadY(L + c) }
  ];
}

export function toLocal(t: Terminus, x: number, z: number): { p: number; q: number } {
  return { p: -t.arriveDir * (x - t.cx), q: t.arriveDir * (z - t.cz) };
}

export function toWorld(t: Terminus, p: number, q: number): { x: number; z: number } {
  return { x: t.cx - t.arriveDir * p, z: t.cz + t.arriveDir * q };
}

/**
 * Terminus dont la zone de manœuvre contient z (au-delà de l'arrêt terminus), sinon null.
 * margin (m) étend la zone vers la ligne.
 */
export function terminusZoneAt(termini: readonly Terminus[] | undefined, z: number, margin = 0): Terminus | null {
  if (!termini) return null;
  for (const t of termini) if (t.arriveDir * (z - t.cz) > ZONE_Q0 - margin) return t;
  return null;
}

/** Abscisse z où commence la zone de manœuvre d'un terminus (côté ligne) */
export function terminusZoneStart(t: Terminus): number {
  return t.cz + t.arriveDir * ZONE_Q0;
}

/** Distance signée (m) d'un point (repère d'arrivée) à la place de la gare (< 0 : dedans) */
function plazaDist(p: number, q: number): number {
  const dRing = Math.hypot(p, q) - PLAZA_R;
  const ex = Math.abs(p) - PLAZA_P;
  const ez = Math.max(PLAZA_QA - q, q - PLAZA_QB);
  const dBox = ex > 0 || ez > 0 ? Math.hypot(Math.max(ex, 0), Math.max(ez, 0)) : Math.max(ex, ez);
  return Math.min(dRing, dBox);
}

/**
 * Emprise des gares (monde) : vrai si le point est sur la place d'une gare — rond-point et
 * ses abords, aire et bâtiment de la gare, parking (rien d'autre ne doit s'y poser).
 * margin élargit l'emprise.
 */
export function inTerminusFootprint(termini: readonly Terminus[] | undefined, x: number, z: number, margin = 0): boolean {
  if (!termini) return false;
  for (const t of termini) {
    const { p, q } = toLocal(t, x, z);
    if (plazaDist(p, q) < margin) return true;
  }
  return false;
}

/**
 * Aplanissement du terrain autour des gares (monde) : 1 sur la place, 0 au-delà de
 * blend mètres. Le sol y est ramené au niveau de la chaussée.
 */
export function stationFlatWeight(termini: readonly Terminus[] | undefined, x: number, z: number, blend = 34): number {
  if (!termini) return 0;
  let w = 0;
  for (const t of termini) {
    const { p, q } = toLocal(t, x, z);
    w = Math.max(w, 1 - smooth01(2, blend, plazaDist(p, q)));
  }
  return w;
}

/** Vrai si z est dans l'anneau d'un rond-point (|q| < r) : on n'y peint ni ne borde la route */
export function inRingSpan(termini: readonly Terminus[] | undefined, z: number, r = RING_WALK + 0.5): boolean {
  if (!termini) return false;
  for (const t of termini) if (Math.abs(z - t.cz) < r) return true;
  return false;
}

/** Vrai si (z, côté) est l'ouverture de l'aire de la gare (bordure et trottoir interrompus) */
export function inApronOpening(termini: readonly Terminus[] | undefined, z: number, side: number, pad = 0): boolean {
  if (!termini) return false;
  for (const t of termini) {
    // Côté droit du taxibe qui arrive : décalage signé de signe −arriveDir
    if (side !== -t.arriveDir) continue;
    const q = t.arriveDir * (z - t.cz);
    if (q > APRON_QA - pad && q < APRON_QB + pad) return true;
  }
  return false;
}

export interface TerminusClamp {
  x: number;
  z: number;
  /** Déplacement appliqué (0 si le centre du bus était déjà dans l'aire praticable) */
  push: number;
}

/**
 * Ramène le centre du bus dans l'aire praticable du terminus : voie d'accès, aire de la
 * gare ou anneau du rond-point (la sortie d'en face est barrée).
 */
export function clampToTerminus(t: Terminus, x: number, z: number): TerminusClamp {
  const { p, q } = toLocal(t, x, z);
  const cand: [number, number][] = [];
  // Voie d'accès
  cand.push([Math.min(LANE_LIMIT, Math.max(-LANE_LIMIT, p)), Math.min(ACCESS_Q1, q)]);
  // Aire de la gare
  cand.push([Math.min(APRON_P1, Math.max(APRON_P0, p)), Math.min(APRON_Q1, Math.max(APRON_Q0, q))]);
  // Anneau
  const d = Math.hypot(p, q);
  if (d < 1e-6) cand.push([RING_MIN_C, 0]);
  else {
    const dc = Math.min(RING_MAX_C, Math.max(RING_MIN_C, d));
    cand.push([(p / d) * dc, (q / d) * dc]);
  }
  let best = cand[0];
  let bestD = Infinity;
  for (const c of cand) {
    const dd = Math.hypot(c[0] - p, c[1] - q);
    if (dd < bestD) {
      bestD = dd;
      best = c;
    }
  }
  if (bestD < 1e-6) return { x, z, push: 0 };
  const w = toWorld(t, best[0], best[1]);
  return { x: w.x, z: w.z, push: bestD };
}

export interface RingPath {
  /** Longueur (m) : arc d'entrée + anneau + arc de sortie */
  length: number;
  /** q (repère d'arrivée) où la voie d'arrivée rejoint l'arc d'entrée — et où repart la sortie */
  qJoin: number;
  /** Position monde et cap (forward = (sin yaw, cos yaw)) à l'abscisse s du trajet */
  at(s: number): { x: number; z: number; yaw: number };
}

/**
 * Trajet des voitures du trafic au rond-point (circulation à droite) : voie d'arrivée en
 * p = lane, arc d'entrée vers la droite tangent à l'anneau (rayon R), tour de l'îlot par la
 * gauche, arc de sortie vers la droite jusqu'à la voie de retour (p = −lane). Tout est
 * tangent : pas d'à-coup de cap.
 */
export function ringTrafficPath(t: Terminus, lane = 3.05, R = RING_MID, r1 = 6): RingPath {
  const cp = lane + r1;
  const qc = -Math.sqrt((R + r1) * (R + r1) - cp * cp);
  const phiX = Math.atan2(-qc, cp);
  const thE = Math.atan2(qc, cp);
  const thX = Math.PI - thE;
  const L1 = r1 * phiX;
  const L2 = R * (thX - thE);
  const d = t.arriveDir;
  const out = (p: number, q: number, dp: number, dq: number) => {
    const w = toWorld(t, p, q);
    return { x: w.x, z: w.z, yaw: Math.atan2(-d * dp, d * dq) };
  };
  return {
    length: 2 * L1 + L2,
    qJoin: qc,
    at(s: number) {
      if (s < L1) {
        // Arc d'entrée autour de (cp, qc), sens horaire depuis l'angle π
        const phi = Math.PI - Math.max(0, s) / r1;
        return out(cp + r1 * Math.cos(phi), qc + r1 * Math.sin(phi), Math.sin(phi), -Math.cos(phi));
      }
      if (s < L1 + L2) {
        const th = thE + (s - L1) / R;
        return out(R * Math.cos(th), R * Math.sin(th), -Math.sin(th), Math.cos(th));
      }
      // Arc de sortie autour de (−cp, qc), sens horaire jusqu'à l'angle 0
      const phi = Math.max(0, phiX - (s - L1 - L2) / r1);
      return out(-cp + r1 * Math.cos(phi), qc + r1 * Math.sin(phi), Math.sin(phi), -Math.cos(phi));
    }
  };
}
