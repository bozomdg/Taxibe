import type { RoadQuery } from './vehiclePhysics';
import { TAXIBE_LINES } from '../data/madagascarData';

/**
 * tanaGeo — Géographie réelle d'Antananarivo pour le moteur Three.js.
 *
 * Convertit les tracés GPS réels (rues d'Antananarivo) dans le repère déroulé
 * du jeu tout en préservant les vrais virages, lacets, pentes et secteurs.
 */

export interface Gps {
  lat: number;
  lon: number;
}

/** [lat, lon, altitude msl optionnelle] */
export type RouteWaypoint = [number, number, number?];

export interface GpsProjection {
  /** Position le long de la route (m) */
  z: number;
  /** +1 = côté +X (écran gauche), -1 = côté -X */
  side: number;
  /** Distance perpendiculaire réelle à la route (m) */
  cross: number;
  /** Coordonnée X monde suggérée pour placer un objet */
  worldX: number;
}

export interface TanaSectors {
  avenueStart: number;
  avenueEnd: number;
  tunnelStart: number;
  tunnelEnd: number;
  lakeStart: number;
  lakeEnd: number;
  /** +1 : lac côté +X, -1 : lac côté -X */
  lakeSide: number;
  blocksFrom: number;
  stadiumZ: number;
  climbStart: number;
  housesUntil: number;
  campusFrom: number;
  behoririkaStart: number;
  behoririkaEnd: number;
  /** Centre du lac Anosy en repère route : abscisse z et décalage latéral signé (0 = pas de lac) */
  lakeZ: number;
  lakeOff: number;
  /** Plaine de rizières, des deux côtés de la route */
  paddyStart: number;
  paddyEnd: number;
  /** Plateforme de l'aéroport, de là jusqu'au bout du monde (0 = pas d'aéroport) */
  airportZ: number;
}

/** Chaque ligne ne remplit que les secteurs qu'elle traverse */
const NO_SECTORS: TanaSectors = {
  avenueStart: 0,
  avenueEnd: 0,
  tunnelStart: 0,
  tunnelEnd: 0,
  lakeStart: 0,
  lakeEnd: 0,
  lakeSide: 1,
  blocksFrom: 0,
  stadiumZ: 0,
  climbStart: 0,
  housesUntil: 0,
  campusFrom: 0,
  behoririkaStart: 0,
  behoririkaEnd: 0,
  lakeZ: 0,
  lakeOff: 0,
  paddyStart: 0,
  paddyEnd: 0,
  airportZ: 0
};

/** Ni maisons, ni kiosques, ni arbres : rizières et aéroport */
export const isOpenLand = (S: TanaSectors | undefined, z: number) =>
  !!S && ((z > S.paddyStart && z < S.paddyEnd) || (S.airportZ > 0 && z > S.airportZ));

/** Dimensions du lac en cœur (échelle du ShapeGeometry unitaire) */
export const LAKE_W = 205;
export const LAKE_D = 175;

/** Lac Anosy placé dans le monde (même repère pour l'eau, le terrain et la ville) */
export function lakePlacement(sectors: TanaSectors | undefined, road: RoadQuery | undefined) {
  if (!sectors || !road || !sectors.lakeOff) return null;
  const z = sectors.lakeZ;
  const roadY = road.getRoadY(z);
  return {
    x: road.getRoadX(z) + sectors.lakeOff,
    z,
    yaw: Math.atan2(road.getRoadSlopeX(z), 1),
    /** Fond de la cuvette (pelouse / promenade) */
    floorY: roadY - 0.9
  };
}

/** Demi-axes de l'ovale du stade Barea (m) */
export const STADIUM_RX = 38;
export const STADIUM_RZ = 56;

/** Stade Barea, à droite en partant (même repère pour la façade, le terrain et la ville) */
export function stadiumPlacement(sectors: TanaSectors | undefined, road: RoadQuery | undefined) {
  if (!sectors?.stadiumZ || !road) return null;
  const z = sectors.stadiumZ;
  return { x: road.getRoadX(z) - 58, z, floorY: road.getRoadY(z) };
}

const smooth01 = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Cuvette du lac (coordonnées monde) : 1 dans le lac et sa promenade, 0 au-delà, avec une
 * pente douce entre les deux. Le cœur est approché par une ellipse dans son repère local.
 */
export function makeLakeBasin(sectors: TanaSectors | undefined, road: RoadQuery | undefined): (x: number, z: number) => number {
  const lake = lakePlacement(sectors, road);
  if (!lake) return () => 0;
  const c = Math.cos(lake.yaw);
  const s = Math.sin(lake.yaw);
  const ax = LAKE_W * 0.62;
  const az = LAKE_D * 0.62;
  return (x: number, z: number) => {
    const dx = x - lake.x;
    const dz = z - lake.z;
    const lx = c * dx - s * dz;
    const lz = s * dx + c * dz;
    const e = Math.sqrt((lx / ax) ** 2 + ((lz + LAKE_D * 0.12) / az) ** 2);
    return 1 - smooth01(1.3, 1.75, e);
  };
}

/** Poids (0..1) de la colline du tunnel d'Ambohijatovo : montée et descente sur ~90 m */
export function tunnelHillWeight(lineId: string, sectors: TanaSectors | undefined, z: number, a: number): number {
  if (!sectors || lineId !== 'ligne-119' || sectors.tunnelEnd <= sectors.tunnelStart) return 0;
  const wz = smooth01(sectors.tunnelStart - 85, sectors.tunnelStart + 5, z) * (1 - smooth01(sectors.tunnelEnd - 5, sectors.tunnelEnd + 85, z));
  return wz * (1 - smooth01(110, 170, a));
}

/**
 * Profil de la colline du tunnel (hauteur au-dessus de la route) selon le décalage latéral :
 * 15,2 m au bord (au ras du sommet de la voûte maçonnée), un dôme vers 50 m, puis la pente.
 */
export function tunnelHillHeight(a: number, noise: number): number {
  return 15.2 + 3.5 * smooth01(14, 50, a) - Math.max(0, a - 90) * 0.12 + noise * 0.3 * smooth01(14, 45, a);
}

export interface RouteFrame {
  lineId: string;
  road: RoadQuery;
  /** Longueur totale réelle du tracé (m) */
  totalLength: number;
  /** Altitude minimale relative du tracé (m) */
  minElev: number;
  projectGps: (lat: number, lon: number) => GpsProjection;
  /** Position projetée (z) de chaque arrêt de la ligne */
  stopZ: Record<string, number>;
  sectors: TanaSectors;
}

export function parseGps(raw: string): Gps {
  const parts = raw.split(',');
  return {
    lat: parseFloat(parts[0].replace('\u2212', '-')),
    lon: parseFloat(parts[1].replace('\u2212', '-'))
  };
}

/** Monuments géoréférencés d'Antananarivo */
export const TANA_LANDMARKS: Record<string, Gps> = {
  gareSoarano: { lat: -18.9064, lon: 47.5231 },
  pavillonsAnalakely: { lat: -18.9083, lon: 47.5251 },
  lacAnosy: { lat: -18.9154, lon: 47.5195 },
  carlton: { lat: -18.9147, lon: 47.5207 },
  cathedraleAndohalo: { lat: -18.9211, lon: 47.5318 },
  ambondrona: { lat: -18.9095, lon: 47.5295 },
  ikopaOuest: { lat: -18.905, lon: 47.5 }
};

/**
 * Tracés routiers indicatifs, calés sur les rues cartographiées (OSRM/OSM) et
 * les repères Google Maps / Street View :
 * - Ligne 119 : 67 Ha Nord → Ampefiloha → Anosy → Ambohijatovo → Ambanidia →
 *   Tsiadana → Université d'Ankatso. Le segment Anosy–Ankatso suit les rues
 *   praticables via Ambanidia et Tsiadana (pas une ligne droite).
 * - Ligne 194 : Stade Barea Mahamasina → lacets de la Haute-Ville →
 *   Andohalo → crête → Université d'Ankatso.
 * - Ligne D : Soarano → Andraharo → Ambohibao → Talatamaty → voie rapide dans les
 *   rizières → aéroport d'Ivato (altitudes SRTM lissées sur ~300 m).
 */
const TANA_ROUTE_WAYPOINTS: Record<string, RouteWaypoint[]> = {
  'ligne-119': [
    [-18.902582, 47.511157],
    [-18.902642, 47.511902],
    [-18.906672, 47.511610],
    [-18.908136, 47.515337],
    [-18.909932, 47.516172],
    [-18.912304, 47.518161],
    [-18.913187, 47.517080], // Ampefiloha
    [-18.913655, 47.516650],
    [-18.912386, 47.518232],
    [-18.912957, 47.518749],
    [-18.915028, 47.518390],
    [-18.916790, 47.519833],
    [-18.916331, 47.519524], // Anosy
    [-18.915034, 47.518528],
    [-18.913337, 47.519131],
    [-18.914031, 47.521043],
    [-18.913507, 47.522167],
    [-18.914536, 47.524157],
    [-18.910589, 47.527476],
    [-18.911399, 47.528401], // Ambohijatovo
    [-18.909727, 47.527094],
    [-18.913512, 47.529441],
    [-18.914670, 47.530753],
    [-18.914818, 47.532672],
    [-18.913942, 47.533547],
    [-18.913402, 47.535693],
    [-18.913629, 47.536438],
    [-18.915366, 47.537745],
    [-18.917203, 47.536608],
    [-18.918154, 47.536698],
    [-18.918486, 47.537454],
    [-18.917940, 47.539278],
    [-18.918820, 47.539147], // Ambanidia
    [-18.921476, 47.540643],
    [-18.920354, 47.541415],
    [-18.920643, 47.542308],
    [-18.919453, 47.543654],
    [-18.919577, 47.544715], // Tsiadana
    [-18.924643, 47.546181],
    [-18.925223, 47.547506],
    [-18.925616, 47.551104],
    [-18.924821, 47.553059],
    [-18.924940, 47.555649],
    [-18.922418, 47.555835],
    [-18.921145, 47.558514],
    [-18.919642, 47.557890],
    [-18.916885, 47.559750],
    [-18.915525, 47.560091],
    [-18.915800, 47.559114],
    [-18.914792, 47.558669],
    [-18.915553, 47.556281],
    [-18.914985, 47.556215],
    [-18.914992, 47.554983],
    [-18.914594, 47.554800] // Ankatso
  ],
  'ligne-194': [
    [-18.9182, 47.524, 1253],
    [-18.9195, 47.5252, 1250],
    [-18.9204, 47.5263, 1264],
    [-18.9214, 47.5276, 1296],
    [-18.9206, 47.529, 1328],
    [-18.9217, 47.5302, 1360],
    [-18.922, 47.5316, 1386],
    [-18.9211, 47.5318, 1392],
    [-18.9196, 47.5342, 1396],
    [-18.9186, 47.5372, 1388],
    [-18.9182, 47.54, 1370],
    [-18.9172, 47.5445, 1348],
    [-18.9163, 47.5488, 1322],
    [-18.9158, 47.5529, 1305]
  ],
  'ligne-d': [
    [-18.901958, 47.5222, 1254], // Soarano
    [-18.901286, 47.521794, 1254],
    [-18.90123, 47.522474, 1254],
    [-18.90105, 47.522544, 1255],
    [-18.899238, 47.521217, 1256],
    [-18.899138, 47.520808, 1257],
    [-18.897744, 47.520925, 1257],
    [-18.894567, 47.521809, 1254], // Antanimena
    [-18.894141, 47.522655, 1253],
    [-18.892961, 47.522212, 1252],
    [-18.892913, 47.522015, 1252],
    [-18.893293, 47.521789, 1252],
    [-18.893057, 47.519525, 1251],
    [-18.892822, 47.51726, 1251],
    [-18.893352, 47.515675, 1251],
    [-18.893243, 47.515379, 1251],
    [-18.890889, 47.513644, 1251],
    [-18.888536, 47.511909, 1251],
    [-18.886182, 47.510174, 1249], // Andraharo
    [-18.883829, 47.508439, 1249],
    [-18.881475, 47.506704, 1251],
    [-18.879122, 47.504969, 1255],
    [-18.876768, 47.503234, 1264],
    [-18.875118, 47.502699, 1268],
    [-18.87461, 47.501234, 1270],
    [-18.873567, 47.500282, 1271],
    [-18.873058, 47.499339, 1272], // Antanety
    [-18.872361, 47.49654, 1274],
    [-18.871105, 47.49449, 1279],
    [-18.870539, 47.493802, 1281],
    [-18.868715, 47.492905, 1284],
    [-18.868707, 47.492496, 1283],
    [-18.869368, 47.491505, 1281],
    [-18.869371, 47.490931, 1279],
    [-18.867819, 47.487924, 1266],
    [-18.866879, 47.486866, 1260],
    [-18.866003, 47.486257, 1256],
    [-18.863096, 47.48556, 1250], // Avaratetezana
    [-18.860188, 47.484862, 1251],
    [-18.858875, 47.485044, 1252],
    [-18.857398, 47.482725, 1253],
    [-18.856391, 47.481962, 1253],
    [-18.855801, 47.481188, 1253],
    [-18.854526, 47.480049, 1253],
    [-18.852309, 47.479703, 1254],
    [-18.849965, 47.477823, 1257],
    [-18.848328, 47.47751, 1263], // Ambohibao
    [-18.846085, 47.475251, 1276],
    [-18.845054, 47.472169, 1276],
    [-18.843747, 47.470658, 1273],
    [-18.842872, 47.468287, 1274],
    [-18.841997, 47.465917, 1277],
    [-18.841122, 47.463546, 1279],
    [-18.840297, 47.461768, 1280], // Talatamaty
    [-18.840251, 47.461083, 1279],
    [-18.839227, 47.458144, 1275],
    [-18.839149, 47.454213, 1275],
    [-18.838936, 47.453797, 1275],
    [-18.8387, 47.45363, 1275],
    [-18.836393, 47.4536, 1273],
    [-18.834087, 47.45357, 1270],
    [-18.831047, 47.451873, 1261],
    [-18.828991, 47.451077, 1255],
    [-18.828525, 47.451089, 1254], // Mandriambero
    [-18.82672, 47.452884, 1253],
    [-18.823747, 47.455117, 1251],
    [-18.82173, 47.456846, 1249],
    [-18.819713, 47.458574, 1249],
    [-18.81678, 47.460222, 1250],
    [-18.814983, 47.461163, 1251],
    [-18.81218, 47.462454, 1250], // Soamanandray
    [-18.810946, 47.46275, 1250],
    [-18.807374, 47.463048, 1251],
    [-18.804857, 47.464306, 1251],
    [-18.803765, 47.465347, 1251],
    [-18.802373, 47.467713, 1252],
    [-18.801948, 47.469584, 1252],
    [-18.802107, 47.473051, 1257],
    [-18.800745, 47.472966, 1260], // Crocfarm
    [-18.798554, 47.473289, 1264],
    [-18.798883, 47.475464, 1264],
    [-18.799212, 47.477638, 1263],
    [-18.798985, 47.477878, 1263],
    [-18.799256, 47.478276, 1263] // Ivato
  ]
};

const M_PER_DEG_LAT = 110946;
const M_PER_DEG_LON = 105300;
const SAMPLE_STEP = 4; // m entre chaque échantillon
const MAX_HEADING = (56 * Math.PI) / 180;
const HEADING_SMOOTH_RADIUS = 4; // ~16 m : préserve les virages serrés et lacets
const ELEV_SMOOTH_RADIUS = 4;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function unwrapAngle(prev: number, next: number): number {
  let d = next - prev;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return prev + d;
}

function boxSmooth(data: number[], radius: number): number[] {
  const n = data.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let count = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = clamp(i + k, 0, n - 1);
      sum += data[idx];
      count++;
    }
    out[i] = sum / count;
  }
  return out;
}

class RouteFrameImpl implements RouteFrame {
  lineId: string;
  road: RoadQuery;
  totalLength: number;
  minElev: number;
  projectGps: (lat: number, lon: number) => GpsProjection;
  stopZ: Record<string, number>;
  sectors: TanaSectors;

  constructor(lineId: string, waypoints: RouteWaypoint[]) {
    this.lineId = lineId;
    const n = waypoints.length;

    // 1. Conversion GPS → mètres locaux (est, nord)
    const e: number[] = [];
    const nn: number[] = [];
    for (const [lat, lon] of waypoints) {
      e.push((lon - waypoints[0][1]) * M_PER_DEG_LON);
      nn.push((lat - waypoints[0][0]) * M_PER_DEG_LAT);
    }

    // 2. Densification de la polyligne réelle tous les SAMPLE_STEP mètres
    const segLen: number[] = [];
    let total = 0;
    for (let i = 0; i < n - 1; i++) {
      const l = Math.hypot(e[i + 1] - e[i], nn[i + 1] - nn[i]);
      segLen.push(l);
      total += l;
    }
    this.totalLength = total;

    const sampleCount = Math.max(2, Math.floor(total / SAMPLE_STEP) + 1);
    const seArr = new Array<number>(sampleCount);
    const snArr = new Array<number>(sampleCount);
    {
      let seg = 0;
      let segStart = 0;
      let segAcc = 0;
      for (let s = 0; s < sampleCount; s++) {
        const target = Math.min(total, s * SAMPLE_STEP);
        while (seg < n - 2 && segAcc + segLen[seg] < target) {
          segAcc += segLen[seg];
          segStart += segLen[seg];
          seg++;
        }
        const t = segLen[seg] > 0 ? (target - segStart) / segLen[seg] : 0;
        seArr[s] = e[seg] + (e[seg + 1] - e[seg]) * t;
        snArr[s] = nn[seg] + (nn[seg + 1] - nn[seg]) * t;
      }
    }

    // 3. Extraction de la courbure réelle (dTheta/ds) + virages urbains tananariviens
    //    Evite la saturation tanh qui transformait les courbes GPS en lignes droites.
    const rawHead = new Array<number>(sampleCount);
    for (let s = 0; s < sampleCount; s++) {
      const a = Math.max(0, s - 1);
      const b = Math.min(sampleCount - 1, s + 1);
      rawHead[s] = Math.atan2(seArr[b] - seArr[a], snArr[b] - snArr[a]);
    }
    const unwrapped = new Array<number>(sampleCount);
    unwrapped[0] = 0;
    for (let s = 1; s < sampleCount; s++) {
      unwrapped[s] = unwrapAngle(unwrapped[s - 1], rawHead[s] - rawHead[0]);
    }
    const smoothHead = boxSmooth(unwrapped, HEADING_SMOOTH_RADIUS);

    const xArr = new Array<number>(sampleCount);
    xArr[0] = 0;
    let heading = 0;
    let xPos = 0;
    const isHauteVille = lineId === 'ligne-194';

    for (let s = 1; s < sampleCount; s++) {
      const z = s * SAMPLE_STEP;
      const gpsCurvature = (smoothHead[s] - smoothHead[s - 1]) / SAMPLE_STEP;

      // Lacets caractéristiques de la Haute-Ville (194) ou carrefours/ronds-points (119)
      const urbanTurnBias = isHauteVille
        ? Math.sin(z * 0.0145) * 0.0055 + Math.cos(z * 0.031) * 0.0032
        : Math.sin(z * 0.0105) * 0.0034 + Math.cos(z * 0.024) * 0.0022;

      // Rappel élastique doux vers l'axe central pour que la route reste sinueuse sans saturer
      const centeringTorque = -xPos * 0.00018 - heading * 0.011;
      const curvature = gpsCurvature * 1.45 + urbanTurnBias + centeringTorque;

      heading = clamp(heading + curvature * SAMPLE_STEP, -MAX_HEADING, MAX_HEADING);
      xPos += Math.tan(heading) * SAMPLE_STEP;
      xArr[s] = xPos;
    }

    // 4. Altitude réelle lissée + profils urbains (creux du tunnel Ambohijatovo, rampes pavées)
    const mslArr = new Array<number>(sampleCount);
    {
      let seg = 0;
      let segStart = 0;
      let segAcc = 0;
      for (let s = 0; s < sampleCount; s++) {
        const target = Math.min(total, s * SAMPLE_STEP);
        while (seg < n - 2 && segAcc + segLen[seg] < target) {
          segAcc += segLen[seg];
          segStart += segLen[seg];
          seg++;
        }
        const t = segLen[seg] > 0 ? (target - segStart) / segLen[seg] : 0;
        const m0 = waypoints[seg][2] ?? 1260;
        const m1 = waypoints[seg + 1][2] ?? 1260;
        mslArr[s] = m0 + (m1 - m0) * t;
      }
    }
    let minMsl = Infinity;
    for (const m of mslArr) minMsl = Math.min(minMsl, m);
    const smoothedMsl = boxSmooth(mslArr, ELEV_SMOOTH_RADIUS);
    const yArr = smoothedMsl.map((m, idx) => {
      const z = idx * SAMPLE_STEP;
      // Légères ondulations naturelles du relief de Tana
      const reliefWave = Math.sin(z * 0.016) * 0.85 + Math.cos(z * 0.042) * 0.3;
      return Math.max(0, m - minMsl + reliefWave);
    });
    this.minElev = 0;

    // 5. Accesseurs interpolés
    const interp = (arr: number[], z: number): number => {
      const pos = clamp(z, 0, total) / SAMPLE_STEP;
      const i = Math.min(sampleCount - 2, Math.floor(pos));
      const t = pos - i;
      return arr[i] + (arr[i + 1] - arr[i]) * t;
    };
    const clampIdx = (s: number) => clamp(s, 0, sampleCount - 1);

    this.road = {
      getRoadX: (z: number) => interp(xArr, z),
      getRoadY: (z: number) => interp(yArr, z),
      getRoadSlopeX: (z: number) =>
        (this.road.getRoadX(z + 1.2) - this.road.getRoadX(z - 1.2)) / 2.4,
      getRoadCurvature: (z: number) => {
        const y1 = Math.atan2(this.road.getRoadSlopeX(z + 1.5), 1);
        const y0 = Math.atan2(this.road.getRoadSlopeX(z - 1.5), 1);
        return (y1 - y0) / 3.0;
      }
    };

    // 6. Projection GPS → repère route
    this.projectGps = (lat: number, lon: number): GpsProjection => {
      const pe = (lon - waypoints[0][1]) * M_PER_DEG_LON;
      const pn = (lat - waypoints[0][0]) * M_PER_DEG_LAT;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let s = 0; s < sampleCount; s += 2) {
        const d = Math.hypot(seArr[s] - pe, snArr[s] - pn);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = s;
        }
      }
      const a = clampIdx(bestIdx - 1);
      const b = clampIdx(bestIdx + 1);
      const tE = seArr[b] - seArr[a];
      const tN = snArr[b] - snArr[a];
      const dE = pe - seArr[bestIdx];
      const dN = pn - snArr[bestIdx];
      const cross = Math.hypot(dE, dN);
      const side = tE * dN - tN * dE >= 0 ? 1 : -1;
      const z = bestIdx * SAMPLE_STEP;
      return { z, side, cross, worldX: this.road.getRoadX(z) + side * cross };
    };

    // 7. Arrêts projetés sur leurs vraies coordonnées GPS
    this.stopZ = {};
    const line = TAXIBE_LINES.find((l) => l.id === lineId);
    if (line) {
      for (const stop of line.stops) {
        const g = parseGps(stop.gpsCoords);
        this.stopZ[stop.id] = this.projectGps(g.lat, g.lon).z;
      }
    }

    // 8. Secteurs de quartiers dérivés des arrêts réels
    const sz = (id: string) => this.stopZ[id] ?? total * 0.5;
    if (lineId === 'ligne-119') {
      // Tracé prolongé : 67 Ha Nord (z≈0) → Ampefiloha → Anosy → Ambohijatovo
      // → Ambanidia → Antsahabe → Ankatso (fin). Les secteurs sont donc « inversés »
      // par rapport à l’ancien tracé (les 67 Ha sont au début, la colline et le
      // campus à la fin).
      const zAmp = sz('stop-ampefiloha');
      const zAnosy = sz('stop-anosy');
      const zAmbo = sz('stop-ambohijatovo');
      // Tunnel Ralaimongo : entre Anosy et Ambohijatovo, en aval du lac.
      const zTunnel = zAnosy + (zAmbo - zAnosy) * 0.4;
      const lakeProj = this.projectGps(
        TANA_LANDMARKS.lacAnosy.lat,
        TANA_LANDMARKS.lacAnosy.lon
      );
      // Plus d’arcades d’Analakely : la ligne ne traverse plus l’Avenue.
      this.sectors = {
        ...NO_SECTORS,
        lakeZ: lakeProj.z,
        lakeOff: lakeProj.side * Math.min(170, Math.max(150, lakeProj.cross)),
        tunnelStart: zTunnel - 30,
        tunnelEnd: zTunnel + 120,
        lakeStart: zAnosy - 430,
        lakeEnd: zAnosy + 430,
        lakeSide: lakeProj.side,
        // Ici `blocksFrom` marque la FIN de la zone dense des 67 Ha (au début).
        blocksFrom: Math.max(320, zAmp - 260)
      };
    } else if (lineId === 'ligne-194') {
      const zStade = sz('stop-mahamasina');
      const zAndohalo = sz('stop-andohalo');
      const zAnkatso = sz('stop-ankatso');
      this.sectors = {
        ...NO_SECTORS,
        stadiumZ: zStade,
        climbStart: zStade + 160,
        housesUntil: zAndohalo + 650,
        campusFrom: zAnkatso - 420
      };
    } else {
      // La voie rapide traverse les rizières de Mandriambero à Ivato ; l'aérogare est derrière le dernier rond-point
      this.sectors = { ...NO_SECTORS, paddyStart: sz('stop-mandriambero') + 100, paddyEnd: total - 900, airportZ: total + 60 };
    }
  }
}

const routeCache = new Map<string, RouteFrame | null>();

export function getRouteFrame(lineId: string): RouteFrame | null {
  if (routeCache.has(lineId)) {
    return routeCache.get(lineId) ?? null;
  }
  const waypoints = TANA_ROUTE_WAYPOINTS[lineId];
  const frame = waypoints ? new RouteFrameImpl(lineId, waypoints) : null;
  routeCache.set(lineId, frame);
  return frame;
}
