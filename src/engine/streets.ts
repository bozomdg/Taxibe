/**
 * Réseau de rues, phase 3 (option A de docs/audit-phase1.md) : la ligne reste le ruban x = f(z) de la
 * route, et des ruelles droites s'y branchent en T. La physique du taxi-be roule dans le repère de la
 * rue où il se trouve (s le long de la rue depuis l'axe de la ligne, l vers sa gauche) ; le reste du jeu
 * lit la projection sur la ligne (z monde, écart x − f(z)), exacte même loin de la route.
 * Pur (pas de rendu) : testé par tools/streetCheck.ts.
 */
import type { RoadQuery } from './vehiclePhysics';

/** Gabarit d'une ruelle (m). */
export const STREET = {
  /** demi-largeur de la chaussée pavée, puis bord extérieur des trottoirs */
  half: 3.4,
  walkHalf: 5.0,
  /** rampe par-dessus le trottoir de la ligne (+0,26) : de rampFrom à rampTo, puis palier jusqu'à flatTo */
  rampFrom: 4.6,
  rampTo: 7.2,
  rampH: 0.25,
  flatTo: 10,
  /** le pavé dessiné passe ce peu au-dessus de la surface roulée (la chaussée de la ligne est à +0,04) */
  lift: 0.055,
  /** colonnes de la grille du terrain : le relief y est linéaire entre deux, le profil ne casse qu'à elles */
  columns: [14, 34, 70],
  maxGrade: 0.14,
  /** placette du fond (centre, rayon) : elle s'arrête avant la colonne 70, au-delà le terrain remonte */
  placetteS: 60,
  placetteR: 9.5,
  /** longueur prise par le demi-tour automatique (il part à turnLen − 12, comme au terminus) */
  turnLen: 66,
  /** le taxi-be ne passe ni le fond de la placette ni l'autre bord de la ligne */
  sMax: 67.5,
  sMin: -9.4,
  /** façades des maisons de la ruelle */
  lotFrom: 10.6,
  /** zone où l'on passe de la ligne à la ruelle et retour */
  enterS: 13,
  enterL: 8,
  leaveS: 9.4,
  /** il faut être mieux aligné de tant (rad) pour changer de rue : pas de va-et-vient */
  hysteresis: 0.08
} as const;

export interface SideStreet {
  /** 1, 2… (0 = la ligne) */
  id: number;
  name: string;
  /** carrefour sur la ligne et côté de la ruelle (+1 : côté +x, à gauche en allant vers +z) */
  zJ: number;
  side: 1 | -1;
  /** origine du repère (axe de la ligne au carrefour) et cap monde de +s */
  x0: number;
  z0: number;
  yaw: number;
  /** profil en long : cassures (s croissants) et hauteurs monde */
  ps: number[];
  py: number[];
  /** repère local pour stepVehiclePhysics : z = s, voie = l ; chaussée pavée */
  query: RoadQuery;
}

export interface StreetNet {
  road: RoadQuery;
  length: number;
  streets: SideStreet[];
}

const TAU = Math.PI * 2;
export const wrapAngle = (a: number) => a - TAU * Math.round(a / TAU);

/** Repère de la ruelle → monde (convention three.js : +z local tourné de yaw donne (sin, cos)). */
export function streetToWorld(st: SideStreet, s: number, l: number): { x: number; z: number } {
  const c = Math.cos(st.yaw);
  const n = Math.sin(st.yaw);
  return { x: st.x0 + l * c + s * n, z: st.z0 - l * n + s * c };
}

export function worldToStreet(st: SideStreet, x: number, z: number): { s: number; l: number } {
  const dx = x - st.x0;
  const dz = z - st.z0;
  const c = Math.cos(st.yaw);
  const n = Math.sin(st.yaw);
  return { s: dx * n + dz * c, l: dx * c - dz * n };
}

/** Hauteur de la chaussée de la ruelle à l'abscisse s (rampe adoucie, puis segments droits). */
export function streetHeight(st: SideStreet, s: number): number {
  const { ps, py } = st;
  if (s <= ps[0]) return py[0];
  for (let i = 1; i < ps.length; i++) {
    if (s > ps[i]) continue;
    let t = (s - ps[i - 1]) / (ps[i] - ps[i - 1]);
    if (ps[i - 1] === STREET.rampFrom) t = t * t * (3 - 2 * t);
    return py[i - 1] + (py[i] - py[i - 1]) * t;
  }
  return py[py.length - 1];
}

/**
 * Ruelle perpendiculaire à la ligne en zJ, du côté `side`. `ground(s)` donne le relief naturel à s m de
 * l'axe : le profil le suit aux colonnes du terrain, pente bornée à STREET.maxGrade.
 */
export function makeSideStreet(
  id: number,
  name: string,
  road: RoadQuery,
  zJ: number,
  side: 1 | -1,
  ground: (s: number) => number
): SideStreet {
  const y0 = road.getRoadY(zJ);
  const ps: number[] = [0, STREET.rampFrom, STREET.rampTo, STREET.flatTo];
  const py: number[] = [y0, y0, y0 + STREET.rampH, y0 + STREET.rampH];
  for (const c of STREET.columns) {
    const prevY = py[py.length - 1];
    const rise = STREET.maxGrade * (c - ps[ps.length - 1]);
    ps.push(c);
    py.push(Math.min(prevY + rise, Math.max(prevY - rise, ground(c))));
  }
  const sx = road.getRoadSlopeX(zJ);
  const st: SideStreet = {
    id,
    name,
    zJ,
    side,
    x0: road.getRoadX(zJ),
    z0: zJ,
    // perpendiculaire à la tangente (sx, 1) : même direction que les rangées du terrain
    yaw: Math.atan2(side, -side * sx),
    ps,
    py,
    query: { getRoadX: () => 0, getRoadY: () => 0, getRoadSlopeX: () => 0, getRoadCurvature: () => 0 }
  };
  st.query = {
    getRoadX: () => 0,
    getRoadY: (s) => streetHeight(st, s),
    getRoadSlopeX: () => 0,
    getRoadCurvature: () => 0,
    isCobble: () => true
  };
  return st;
}

/** Cap monde de l'axe de la rue `id` (0 = la ligne) parcourue dans le sens d. */
export function roadYawOf(net: StreetNet, id: number, z: number, d: 1 | -1): number {
  if (id === 0) {
    const sx = net.road.getRoadSlopeX(z);
    return d === 1 ? Math.atan2(sx, 1) : Math.atan2(-sx, -1);
  }
  return net.streets[id - 1].yaw + (d === 1 ? 0 : Math.PI);
}

/** Sens de la rue le mieux aligné avec un cap monde, et l'écart de cap dans ce sens. */
export function alignTo(net: StreetNet, id: number, z: number, yaw: number): { dir: 1 | -1; rel: number } {
  const r1 = wrapAngle(yaw - roadYawOf(net, id, z, 1));
  const r2 = wrapAngle(yaw - roadYawOf(net, id, z, -1));
  return Math.abs(r1) <= Math.abs(r2) ? { dir: 1, rel: r1 } : { dir: -1, rel: r2 };
}

/** Ce que la physique garde de la position (les autres champs sont dans le repère de la caisse). */
export interface FramePose {
  z: number;
  laneOffset: number;
  routeDir: 1 | -1;
  headingRel: number;
}

/** Projection sur la ligne → repère de la ruelle, juste avant le pas de physique. */
export function toStreetFrame(net: StreetNet, st: SideStreet, p: FramePose): void {
  const x = net.road.getRoadX(p.z) + p.laneOffset;
  const yaw = roadYawOf(net, 0, p.z, p.routeDir) + p.headingRel;
  const { s, l } = worldToStreet(st, x, p.z);
  const a = alignTo(net, st.id, 0, yaw);
  p.z = s;
  p.laneOffset = l;
  p.routeDir = a.dir;
  p.headingRel = a.rel;
}

/** Repère de la ruelle → projection sur la ligne ; `yaw` est le cap monde de la caisse. */
export function toLineFrame(net: StreetNet, st: SideStreet, p: FramePose, yaw: number): void {
  const w = streetToWorld(st, p.z, p.laneOffset);
  const a = alignTo(net, 0, w.z, yaw);
  p.z = w.z;
  p.laneOffset = w.x - net.road.getRoadX(w.z);
  p.routeDir = a.dir;
  p.headingRel = a.rel;
}

/**
 * Rue où doit rouler la physique : on garde la rue courante tant qu'une autre, dont la zone de
 * carrefour contient le taxi-be, n'est pas mieux alignée avec sa caisse (d'au moins l'hystérésis).
 * L'écart de cap reste donc sous la butée de ±0,95 rad de la physique au moment du changement.
 */
export function pickStreet(net: StreetNet, cur: number, x: number, z: number, yaw: number): number {
  let best = cur;
  let bestErr = Math.abs(alignTo(net, cur, z, yaw).rel);
  const consider = (id: number) => {
    const e = Math.abs(alignTo(net, id, z, yaw).rel);
    if (e < bestErr - STREET.hysteresis) {
      best = id;
      bestErr = e;
    }
  };
  if (cur === 0) {
    for (const st of net.streets) {
      const p = worldToStreet(st, x, z);
      if (p.s > -4 && p.s < STREET.enterS && Math.abs(p.l) < STREET.enterL) consider(st.id);
    }
  } else {
    const st = net.streets[cur - 1];
    const p = worldToStreet(st, x, z);
    const lane = x - net.road.getRoadX(z);
    if (p.s < STREET.leaveS && Math.abs(lane) < STREET.leaveS) consider(0);
  }
  return best;
}

/** Rue, abscisse et sens d'un point du réseau (la ligne : s = z). */
export function whereOnNet(net: StreetNet, cur: number, x: number, z: number, yaw: number): { street: number; s: number; dir: 1 | -1 } {
  const dir = alignTo(net, cur, z, yaw).dir;
  // dans la ruelle, au-delà de l'axe de la ligne on compte encore depuis le carrefour
  return cur === 0 ? { street: 0, s: z, dir } : { street: cur, s: Math.max(0, worldToStreet(net.streets[cur - 1], x, z).s), dir };
}

// ---------------------------------------------------------------------------
// Choix du carrefour
// ---------------------------------------------------------------------------

export interface JunctionQuery {
  road: RoadQuery;
  routeLength: number;
  /** z déjà pris (arrêts, commerces, maison) et la marge à laisser autour */
  busy: { z: number; r: number }[];
  /** tronçons fermés d'un côté (lac, stade) ou des deux (side 0 : tunnel, arcades) */
  blocked: { from: number; to: number; side: -1 | 0 | 1 }[];
  /** relief naturel : hauteur monde du terrain sur la rangée z, à l'écart off de l'axe */
  ground: (z: number, off: number) => number;
  /** on cherche d'abord à partir d'ici (devant la maison), puis depuis le début de la ligne */
  from: number;
}

/**
 * Premier carrefour acceptable : sur une rangée du terrain (z multiple de 6), ligne droite et presque
 * plate, loin des arrêts et des commerces, côté où la ruelle s'écarte le moins du relief (déblai ou
 * remblai). Si rien n'est sous 3,5 m d'écart, le meilleur trouvé ; null si aucun z n'est libre.
 */
export function chooseJunction(q: JunctionQuery): { zJ: number; side: 1 | -1 } | null {
  const { road } = q;
  const lo = 150;
  const hi = q.routeLength - 150;
  const free = (z: number) =>
    q.busy.every((b) => Math.abs(z - b.z) >= b.r) &&
    Math.abs(road.getRoadSlopeX(z + 12) - road.getRoadSlopeX(z)) < 0.03 &&
    Math.abs(road.getRoadSlopeX(z - 12) - road.getRoadSlopeX(z)) < 0.03 &&
    Math.abs(road.getRoadY(z + 6) - road.getRoadY(z - 6)) < 0.25;
  const sideOpen = (z: number, side: 1 | -1) =>
    q.blocked.every((b) => z < b.from - 30 || z > b.to + 30 || (b.side !== 0 && b.side !== side));
  /** écart maximal entre la ruelle et le relief naturel à ses colonnes */
  const misfit = (z: number, side: 1 | -1) => {
    const st = makeSideStreet(0, '', road, z, side, (s) => q.ground(z, side * s));
    return Math.max(...STREET.columns.map((c, i) => Math.abs(q.ground(z, side * c) - st.py[4 + i])));
  };
  let best: { zJ: number; side: 1 | -1; err: number } | null = null;
  const start = Math.max(lo, Math.ceil(q.from / 6) * 6);
  const order: number[] = [];
  for (let z = start; z <= hi; z += 6) order.push(z);
  for (let z = Math.ceil(lo / 6) * 6; z < start; z += 6) order.push(z);
  for (const z of order) {
    if (!free(z)) continue;
    for (const side of [-1, 1] as const) {
      if (!sideOpen(z, side)) continue;
      const err = misfit(z, side);
      if (err < 3.5) return { zJ: z, side };
      if (!best || err < best.err) best = { zJ: z, side, err };
    }
  }
  return best && { zJ: best.zJ, side: best.side };
}

// ---------------------------------------------------------------------------
// Itinéraire : plus court chemin sur le réseau, demi-tours compris
// ---------------------------------------------------------------------------

export interface NetPoint {
  street: number;
  s: number;
}

export interface NavInfo {
  /** prochaine manœuvre : arrivée, virage ou demi-tour */
  kind: 'arrive' | 'left' | 'right' | 'uturn';
  /** mètres de route jusqu'à la manœuvre, et jusqu'à l'arrivée */
  dist: number;
  total: number;
  /** point monde de la manœuvre */
  x: number;
  z: number;
  /** rue où elle a lieu (demi-tour) ou où elle mène (virage) */
  street: number;
  /** tracé monde du trajet (mini-carte) */
  path: { x: number; z: number }[];
}

/** Coût d'un virage et d'un demi-tour automatique, en mètres équivalents. */
const TURN_COST = 15;
const UTURN_COST = 25;
/** Le demi-tour automatique part à 12 m du bout (terminus ou fond de ruelle). */
const UTURN_MARGIN = 12;

/** Point monde d'une abscisse du réseau (sur l'axe de la rue). */
export function netToWorld(net: StreetNet, street: number, s: number): { x: number; z: number } {
  return street === 0 ? { x: net.road.getRoadX(s), z: s } : streetToWorld(net.streets[street - 1], s, 0);
}

/**
 * Plus court chemin de `from` (rue, abscisse, sens de la caisse) à `to` : Dijkstra sur les points
 * clés (carrefours, demi-tours, départ, arrivée) dans les deux sens de chaque rue. null si injoignable.
 */
export function planRoute(net: StreetNet, from: NetPoint & { dir: 1 | -1 }, to: NetPoint): NavInfo | null {
  // points clés par rue, triés
  const keys: number[][] = [[UTURN_MARGIN, net.length - UTURN_MARGIN, ...net.streets.map((st) => st.zJ)]];
  for (let i = 0; i < net.streets.length; i++) keys.push([0, STREET.turnLen - UTURN_MARGIN]);
  keys[from.street].push(from.s);
  keys[to.street].push(to.s);
  const nodes: NetPoint[] = [];
  const nodeAt: Map<number, number>[] = keys.map((list, street) => {
    const m = new Map<number, number>();
    for (const s of [...new Set(list)].sort((a, b) => a - b)) {
      m.set(s, nodes.length);
      nodes.push({ street, s });
    }
    return m;
  });
  const sorted = nodeAt.map((m) => [...m.keys()]);
  // la sortie d'une ruelle arrive sur un nœud à part, au z du carrefour, d'où l'on ne peut que rouler :
  // arrivée sur le nœud du carrefour, elle permettait de rentrer aussitôt dans la ruelle (demi-tour gratuit)
  const firstLanding = nodes.length;
  for (const st of net.streets) nodes.push({ street: 0, s: st.zJ });
  const uTurnOk = (p: NetPoint, d: 1 | -1) =>
    p.street === 0
      ? (d === 1 && p.s >= net.length - UTURN_MARGIN) || (d === -1 && p.s <= UTURN_MARGIN)
      : d === 1 && p.s >= STREET.turnLen - UTURN_MARGIN;

  // états : nœud × sens (0 : +1, 1 : -1)
  type Edge = { to: number; cost: number; drive: number; kind: 'drive' | 'turn' | 'uturn' };
  const stateOf = (n: number, d: 1 | -1) => n * 2 + (d === 1 ? 0 : 1);
  const edges = (state: number): Edge[] => {
    const n = state >> 1;
    const d: 1 | -1 = state & 1 ? -1 : 1;
    const p = nodes[n];
    const list = sorted[p.street];
    const out: Edge[] = [];
    const k = list.indexOf(p.s) + d;
    if (k >= 0 && k < list.length) {
      const len = Math.abs(list[k] - p.s);
      out.push({ to: stateOf(nodeAt[p.street].get(list[k])!, d), cost: len, drive: len, kind: 'drive' });
    }
    if (p.street === 0) {
      for (const st of net.streets) {
        if (n < firstLanding && st.zJ === p.s) out.push({ to: stateOf(nodeAt[st.id].get(0)!, 1), cost: TURN_COST, drive: 0, kind: 'turn' });
      }
    } else if (p.s === 0 && d === -1) {
      const j = firstLanding + p.street - 1;
      out.push({ to: stateOf(j, 1), cost: TURN_COST, drive: 0, kind: 'turn' });
      out.push({ to: stateOf(j, -1), cost: TURN_COST, drive: 0, kind: 'turn' });
    }
    if (uTurnOk(p, d)) out.push({ to: stateOf(n, d === 1 ? -1 : 1), cost: UTURN_COST, drive: 0, kind: 'uturn' });
    return out;
  };

  const total = nodes.length * 2;
  const cost = new Array<number>(total).fill(Infinity);
  const prev = new Array<{ from: number; edge: Edge } | null>(total).fill(null);
  const done = new Array<boolean>(total).fill(false);
  const start = stateOf(nodeAt[from.street].get(from.s)!, from.dir);
  const goal = nodeAt[to.street].get(to.s)!;
  cost[start] = 0;
  let reached = -1;
  for (;;) {
    let u = -1;
    for (let i = 0; i < total; i++) if (!done[i] && cost[i] < Infinity && (u < 0 || cost[i] < cost[u])) u = i;
    if (u < 0) break;
    done[u] = true;
    if (u >> 1 === goal) {
      reached = u;
      break;
    }
    for (const e of edges(u)) {
      if (cost[u] + e.cost < cost[e.to]) {
        cost[e.to] = cost[u] + e.cost;
        prev[e.to] = { from: u, edge: e };
      }
    }
  }
  if (reached < 0) return null;

  const chain: { from: number; to: number; edge: Edge }[] = [];
  for (let v = reached; prev[v]; v = prev[v]!.from) chain.unshift({ from: prev[v]!.from, to: v, edge: prev[v]!.edge });
  let dist = 0;
  let totalDrive = 0;
  let maneuver: (typeof chain)[number] | null = null;
  for (const c of chain) {
    if (!maneuver && c.edge.kind !== 'drive') maneuver = c;
    if (!maneuver) dist += c.edge.drive;
    totalDrive += c.edge.drive;
  }
  // tracé : les rues parcourues, la ligne échantillonnée tous les 12 m
  const path: { x: number; z: number }[] = [netToWorld(net, from.street, from.s)];
  for (const c of chain) {
    if (c.edge.kind !== 'drive') continue;
    const a = nodes[c.from >> 1];
    const b = nodes[c.to >> 1];
    const steps = a.street === 0 ? Math.max(1, Math.ceil(Math.abs(b.s - a.s) / 12)) : 1;
    for (let i = 1; i <= steps; i++) path.push(netToWorld(net, a.street, a.s + ((b.s - a.s) * i) / steps));
  }

  if (!maneuver) {
    const w = netToWorld(net, to.street, to.s);
    return { kind: 'arrive', dist, total: totalDrive, x: w.x, z: w.z, street: to.street, path };
  }
  const at = nodes[maneuver.from >> 1];
  const w = netToWorld(net, at.street, at.s);
  if (maneuver.edge.kind === 'uturn') return { kind: 'uturn', dist, total: totalDrive, x: w.x, z: w.z, street: at.street, path };
  const into = nodes[maneuver.to >> 1];
  const dIn: 1 | -1 = maneuver.from & 1 ? -1 : 1;
  const dOut: 1 | -1 = maneuver.to & 1 ? -1 : 1;
  // entrer dans la ruelle : à gauche si elle est du côté de la gauche du sens suivi ; en sortir vers le sens dOut : idem
  const side = net.streets[(into.street === 0 ? at.street : into.street) - 1].side;
  const left = into.street === 0 ? side * dOut > 0 : side * dIn > 0;
  return { kind: left ? 'left' : 'right', dist, total: totalDrive, x: w.x, z: w.z, street: into.street, path };
}
