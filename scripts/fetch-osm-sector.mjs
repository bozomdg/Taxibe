#!/usr/bin/env node
/**
 * Génère un secteur de « carte réelle » d'Antananarivo pour le mode conduite libre.
 *
 * Sources libres, utilisables dans un jeu :
 *  - OpenStreetMap via l'API Overpass : rues, bâtiments, lac, parcs, voies ferrées, arbres
 *    (© contributeurs OpenStreetMap, licence ODbL — l'attribution est affichée en jeu).
 *  - Relief SRTM 30 m via OpenTopoData (données NASA, domaine public), repli sur Open-Meteo.
 *
 * Usage :
 *   node scripts/fetch-osm-sector.mjs                 # secteur par défaut (centre-ville)
 *   node scripts/fetch-osm-sector.mjs centre-ville --refresh   # ignore le cache local
 *
 * Résultat : src/data/sectors/<secteur>.json (coordonnées en mètres, x = est, z = sud).
 * Les réponses brutes des API sont mises en cache dans node_modules/.cache/taxibe-sectors/.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'src', 'data', 'sectors');
const CACHE_DIR = path.join(ROOT, 'node_modules', '.cache', 'taxibe-sectors');
const USER_AGENT = 'taxibe-sector-builder/1.0';

/**
 * Secteurs disponibles. Pour en ajouter un : une bbox (degrés WGS84) de 1 à 3 km de côté,
 * un point de départ (et le nom OSM de sa rue), puis l'enregistrer aussi dans
 * src/engine/realMap/sectors.ts.
 */
const SECTORS = {
  'centre-ville': {
    name: 'Centre-ville — Analakely · Anosy · Mahamasina',
    bbox: { south: -18.9245, west: 47.5135, north: -18.9035, east: 47.5335 },
    // Milieu de l'avenue de l'Indépendance (nom OSM en malgache)
    spawn: { lat: -18.9059, lon: 47.5233, road: "Araben'ny Fahaleovantena" }
  }
};

/** Bande de relief autour du secteur (collines visibles à l'horizon) */
const TERRAIN_MARGIN_M = 450;
const TERRAIN_STEP_M = 40;

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];

// ---------------------------------------------------------------------------
// Utilitaires réseau
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, init = {}, { retries = 4, label = url } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(init.headers || {}) }
      });
      if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      const wait = 1500 * (attempt + 1);
      console.warn(`  ! ${label} : ${err.message} — nouvel essai dans ${wait} ms`);
      await sleep(wait);
    }
  }
  throw lastErr;
}

async function cached(name, refresh, producer) {
  const file = path.join(CACHE_DIR, name);
  if (!refresh && existsSync(file)) {
    console.log(`  (cache) ${name}`);
    return JSON.parse(await readFile(file, 'utf8'));
  }
  const data = await producer();
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(file, JSON.stringify(data));
  return data;
}

async function fetchOverpass(bbox) {
  const b = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  const query = `[out:json][timeout:180];
(
  way["highway"](${b});
  way["building"](${b});
  relation["building"]["type"="multipolygon"](${b});
  way["natural"="water"](${b});
  relation["natural"="water"](${b});
  way["waterway"~"^(river|canal|stream|drain|ditch)$"](${b});
  way["leisure"~"^(park|garden|pitch|stadium|playground|sports_centre)$"](${b});
  way["landuse"~"^(grass|recreation_ground|forest|meadow|farmland|cemetery|village_green|railway|religious)$"](${b});
  way["natural"~"^(wood|scrub|grassland|wetland)$"](${b});
  way["amenity"~"^(parking|marketplace)$"](${b});
  way["place"="square"](${b});
  way["railway"="rail"](${b});
  node["natural"="tree"](${b});
  node["place"~"^(suburb|quarter|neighbourhood)$"](${b});
);
out body geom;`;
  let lastErr;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      console.log(`  Overpass : ${endpoint}`);
      return await fetchJson(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(query)}`
        },
        { retries: 2, label: 'Overpass' }
      );
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function fetchElevations(points) {
  const out = new Array(points.length);
  const BATCH = 100;
  for (let i = 0; i < points.length; i += BATCH) {
    const batch = points.slice(i, i + BATCH);
    let values;
    try {
      const locs = batch.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('|');
      const json = await fetchJson(
        `https://api.opentopodata.org/v1/srtm30m?locations=${locs}&interpolation=cubic`,
        {},
        { retries: 3, label: 'OpenTopoData' }
      );
      values = json.results.map((r) => r.elevation);
      await sleep(1100); // limite publique : 1 requête / seconde
    } catch {
      const lats = batch.map(([lat]) => lat.toFixed(6)).join(',');
      const lons = batch.map(([, lon]) => lon.toFixed(6)).join(',');
      const json = await fetchJson(
        `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`,
        {},
        { retries: 3, label: 'Open-Meteo' }
      );
      values = json.elevation;
    }
    for (let k = 0; k < batch.length; k++) out[i + k] = values[k];
    process.stdout.write(`\r  Relief : ${Math.min(points.length, i + BATCH)}/${points.length} points`);
  }
  process.stdout.write('\n');
  return out;
}

// ---------------------------------------------------------------------------
// Géométrie
// ---------------------------------------------------------------------------
function makeProjection(bbox) {
  const lat0 = (bbox.south + bbox.north) / 2;
  const lon0 = (bbox.west + bbox.east) / 2;
  const phi = (lat0 * Math.PI) / 180;
  const mLat = 111132.954 - 559.822 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi);
  const mLon = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi);
  return {
    lat0,
    lon0,
    mLat,
    mLon,
    toXZ: (lat, lon) => [(lon - lon0) * mLon, -(lat - lat0) * mLat],
    toLatLon: (x, z) => [lat0 - z / mLat, lon0 + x / mLon]
  };
}

const r1 = (v) => Math.round(v * 10) / 10;
const samePt = (a, b) => a[0] === b[0] && a[1] === b[1];

function signedArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  }
  return a / 2;
}

function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > pt[1] !== zj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function centroid(ring) {
  let x = 0;
  let z = 0;
  for (const p of ring) {
    x += p[0];
    z += p[1];
  }
  return [x / ring.length, z / ring.length];
}

/** Liang–Barsky */
function clipSegment(p, q, r) {
  let t0 = 0;
  let t1 = 1;
  const dx = q[0] - p[0];
  const dz = q[1] - p[1];
  const checks = [
    [-dx, p[0] - r.minX],
    [dx, r.maxX - p[0]],
    [-dz, p[1] - r.minZ],
    [dz, r.maxZ - p[1]]
  ];
  for (const [pp, qq] of checks) {
    if (pp === 0) {
      if (qq < 0) return null;
    } else {
      const t = qq / pp;
      if (pp < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  return { a: [p[0] + t0 * dx, p[1] + t0 * dz], b: [p[0] + t1 * dx, p[1] + t1 * dz], t1 };
}

function clipPolyline(pts, rect) {
  const pieces = [];
  let cur = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const seg = clipSegment(pts[i], pts[i + 1], rect);
    if (!seg) {
      if (cur.length > 1) pieces.push(cur);
      cur = [];
      continue;
    }
    if (cur.length === 0) cur.push(seg.a);
    else if (Math.hypot(cur[cur.length - 1][0] - seg.a[0], cur[cur.length - 1][1] - seg.a[1]) > 1e-6) {
      if (cur.length > 1) pieces.push(cur);
      cur = [seg.a];
    }
    cur.push(seg.b);
    if (seg.t1 < 1) {
      pieces.push(cur);
      cur = [];
    }
  }
  if (cur.length > 1) pieces.push(cur);
  return pieces;
}

/** Sutherland–Hodgman contre le rectangle du secteur */
function clipPolygon(ring, rect) {
  const edges = [
    (p) => p[0] >= rect.minX,
    (p) => p[0] <= rect.maxX,
    (p) => p[1] >= rect.minZ,
    (p) => p[1] <= rect.maxZ
  ];
  const intersect = (a, b, k) => {
    const [ax, az] = a;
    const [bx, bz] = b;
    if (k < 2) {
      const x = k === 0 ? rect.minX : rect.maxX;
      const t = (x - ax) / (bx - ax);
      return [x, az + t * (bz - az)];
    }
    const z = k === 2 ? rect.minZ : rect.maxZ;
    const t = (z - az) / (bz - az);
    return [ax + t * (bx - ax), z];
  };
  let out = ring;
  for (let k = 0; k < 4 && out.length; k++) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const inCur = edges[k](cur);
      const inPrev = edges[k](prev);
      if (inCur) {
        if (!inPrev) out.push(intersect(prev, cur, k));
        out.push(cur);
      } else if (inPrev) {
        out.push(intersect(prev, cur, k));
      }
    }
  }
  return out;
}

/** Douglas–Peucker */
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, az] = pts[a];
    const [bx, bz] = pts[b];
    const len = Math.hypot(bx - ax, bz - az) || 1e-9;
    let maxD = 0;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (az - pts[i][1]) - (ax - pts[i][0]) * (bz - az)) / len;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tol && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function dedupe(pts) {
  const out = [];
  for (const p of pts) {
    const q = [r1(p[0]), r1(p[1])];
    if (!out.length || !samePt(out[out.length - 1], q)) out.push(q);
  }
  return out;
}

/** Anneau ouvert (sans point de fermeture), orienté, arrondi au décimètre */
function cleanRing(ring) {
  let pts = dedupe(ring);
  if (pts.length > 1 && samePt(pts[0], pts[pts.length - 1])) pts.pop();
  return pts.length >= 3 ? pts : null;
}

const flat = (pts) => pts.flatMap((p) => p);

/** Assemble les membres d'une relation multipolygone en anneaux fermés */
function assembleRings(memberWays) {
  const pool = memberWays.filter((w) => w.length >= 2).map((w) => w.slice());
  const rings = [];
  while (pool.length) {
    let ring = pool.shift();
    let guard = 0;
    while (!samePt(ring[0], ring[ring.length - 1]) && guard++ < 2000) {
      const end = ring[ring.length - 1];
      const idx = pool.findIndex((w) => samePt(w[0], end) || samePt(w[w.length - 1], end));
      if (idx < 0) break;
      let w = pool.splice(idx, 1)[0];
      if (!samePt(w[0], end)) w = w.slice().reverse();
      ring = ring.concat(w.slice(1));
    }
    if (ring.length >= 4 && samePt(ring[0], ring[ring.length - 1])) rings.push(ring);
  }
  return rings;
}

// ---------------------------------------------------------------------------
// Classification OSM → jeu
// ---------------------------------------------------------------------------
const ROAD_WIDTH = {
  motorway: 14,
  trunk: 12,
  primary: 11,
  secondary: 9.5,
  tertiary: 8,
  unclassified: 6.5,
  residential: 6.5,
  living_street: 5.5,
  service: 4.5,
  track: 3.5,
  pedestrian: 6,
  footway: 2.2,
  path: 1.8,
  steps: 2.5,
  cycleway: 2
};

function roadKind(hw) {
  if (!hw) return null;
  const base = hw.replace(/_link$/, '');
  return ROAD_WIDTH[base] ? base : null;
}

function surfaceCode(tags, kind) {
  const s = (tags.surface || '').toLowerCase();
  if (kind === 'steps') return 'p';
  if (/sett|cobble|paving_stones|unhewn/.test(s)) return 'c';
  if (/unpaved|dirt|ground|gravel|earth|compacted|sand|mud|grass|soil/.test(s)) return 'l';
  if (/asphalt|paved|concrete|chipseal|metal/.test(s)) return 'a';
  if (kind === 'track' || kind === 'path') return 'l';
  if (kind === 'footway' || kind === 'pedestrian' || kind === 'cycleway') return 'p';
  return 'a';
}

function parseNumber(v) {
  if (v === undefined || v === null) return undefined;
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
}

function buildingHeight(tags, area) {
  const h = parseNumber(tags.height);
  if (h && h > 1.5 && h < 200) return { h, lv: undefined };
  const lv = parseNumber(tags['building:levels']);
  if (lv && lv > 0 && lv < 60) return { h: lv * 3.1 + 0.6, lv };
  const kind = tags.building;
  const byType = {
    house: 6.5,
    detached: 6.5,
    semidetached_house: 6.5,
    terrace: 7,
    residential: 7,
    apartments: 13,
    commercial: 10,
    retail: 7,
    office: 16,
    hotel: 18,
    church: 15,
    cathedral: 22,
    chapel: 9,
    mosque: 12,
    temple: 10,
    school: 8,
    university: 10,
    hospital: 11,
    public: 11,
    government: 13,
    civic: 10,
    train_station: 12,
    industrial: 8,
    warehouse: 8,
    hut: 3.2,
    shed: 3,
    garage: 3,
    garages: 3,
    kiosk: 3,
    roof: 4.5,
    stadium: 14,
    grandstand: 12,
    construction: 6
  };
  if (byType[kind]) return { h: byType[kind], lv: undefined };
  if (area < 50) return { h: 4.2, lv: undefined };
  if (area < 160) return { h: 6.5, lv: undefined };
  if (area < 500) return { h: 9.5, lv: undefined };
  if (area < 1500) return { h: 13, lv: undefined };
  return { h: 16, lv: undefined };
}

function greenKind(tags) {
  if (tags.leisure === 'stadium') return 'stadium';
  if (tags.leisure === 'pitch') return 'pitch';
  if (tags.leisure === 'park' || tags.leisure === 'garden') return 'park';
  if (tags.leisure === 'playground' || tags.leisure === 'sports_centre') return 'play';
  if (tags.landuse === 'cemetery') return 'cemetery';
  if (tags.landuse === 'farmland' || tags.natural === 'wetland') return 'paddy';
  if (tags.landuse === 'forest' || tags.natural === 'wood') return 'wood';
  if (tags.natural === 'scrub') return 'scrub';
  if (tags.landuse === 'railway') return 'rail';
  if (tags.landuse === 'religious') return 'plaza';
  if (tags.amenity === 'parking') return 'parking';
  if (tags.amenity === 'marketplace' || tags.place === 'square') return 'plaza';
  if (
    tags.landuse === 'grass' ||
    tags.landuse === 'meadow' ||
    tags.landuse === 'recreation_ground' ||
    tags.landuse === 'village_green' ||
    tags.natural === 'grassland'
  ) {
    return 'grass';
  }
  return null;
}

const WATERWAY_WIDTH = { river: 14, canal: 7, stream: 3, drain: 2.5, ditch: 1.5 };

// ---------------------------------------------------------------------------
// Programme principal
// ---------------------------------------------------------------------------
async function main() {
  const args = process.argv.slice(2);
  const refresh = args.includes('--refresh');
  const sectorId = args.find((a) => !a.startsWith('--')) || 'centre-ville';
  const sector = SECTORS[sectorId];
  if (!sector) {
    console.error(`Secteur inconnu « ${sectorId} ». Disponibles : ${Object.keys(SECTORS).join(', ')}`);
    process.exit(1);
  }
  const { bbox } = sector;
  const proj = makeProjection(bbox);
  const halfW = ((bbox.east - bbox.west) / 2) * proj.mLon;
  const halfH = ((bbox.north - bbox.south) / 2) * proj.mLat;
  const rect = { minX: -halfW, maxX: halfW, minZ: -halfH, maxZ: halfH };
  const bboxKey = `${bbox.south}_${bbox.west}_${bbox.north}_${bbox.east}`;

  console.log(`Secteur ${sectorId} : ${sector.name}`);
  console.log(`  Emprise ${Math.round(halfW * 2)} m × ${Math.round(halfH * 2)} m`);

  const osm = await cached(`${sectorId}-${bboxKey}-osm.json`, refresh, () => fetchOverpass(bbox));

  // --- Relief ---
  const tx0 = -halfW - TERRAIN_MARGIN_M;
  const tz0 = -halfH - TERRAIN_MARGIN_M;
  const cols = Math.ceil((2 * (halfW + TERRAIN_MARGIN_M)) / TERRAIN_STEP_M) + 1;
  const rows = Math.ceil((2 * (halfH + TERRAIN_MARGIN_M)) / TERRAIN_STEP_M) + 1;
  const gridPts = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      gridPts.push(proj.toLatLon(tx0 + c * TERRAIN_STEP_M, tz0 + r * TERRAIN_STEP_M));
    }
  }
  const elev = await cached(
    `${sectorId}-${bboxKey}-elev-${TERRAIN_STEP_M}-${TERRAIN_MARGIN_M}.json`,
    refresh,
    () => fetchElevations(gridPts)
  );
  const valid = elev.filter((e) => Number.isFinite(e));
  const base = Math.floor(Math.min(...valid));
  const fallback = valid.reduce((a, b) => a + b, 0) / valid.length;
  const heights = elev.map((e) => Math.round(((Number.isFinite(e) ? e : fallback) - base) * 10));

  // --- OSM ---
  const roads = [];
  const buildings = [];
  const water = [];
  const waterways = [];
  const green = [];
  const rails = [];
  const trees = [];
  const places = [];
  const toPts = (geom) => geom.filter(Boolean).map((g) => proj.toXZ(g.lat, g.lon));

  const pushBuilding = (ringXZ, tags) => {
    const ring = cleanRing(ringXZ);
    if (!ring) return;
    const area = Math.abs(signedArea(ring));
    if (area < 6) return;
    const c = centroid(ring);
    if (c[0] < rect.minX || c[0] > rect.maxX || c[1] < rect.minZ || c[1] > rect.maxZ) return;
    // Orientation homogène : aire signée positive dans le repère (x, z)
    if (signedArea(ring) < 0) ring.reverse();
    const { h, lv } = buildingHeight(tags, area);
    const b = { h: r1(h), p: flat(ring) };
    if (tags.building && tags.building !== 'yes') b.k = tags.building;
    if (lv) b.lv = lv;
    if (tags.name) b.n = tags.name;
    if (tags['building:colour']) b.c = tags['building:colour'];
    if (tags['roof:colour']) b.rc = tags['roof:colour'];
    buildings.push(b);
  };

  const pushArea = (target, outerXZ, innersXZ, extra) => {
    const outer = cleanRing(clipPolygon(cleanRing(outerXZ) || [], rect));
    if (!outer || Math.abs(signedArea(outer)) < 4) return;
    const holes = (innersXZ || [])
      .map((h) => cleanRing(clipPolygon(cleanRing(h) || [], rect)))
      .filter((h) => h && Math.abs(signedArea(h)) > 4);
    const item = { ...extra, p: flat(outer) };
    if (holes.length) item.holes = holes.map(flat);
    target.push(item);
  };

  for (const el of osm.elements) {
    const tags = el.tags || {};
    if (el.type === 'node') {
      const [x, z] = proj.toXZ(el.lat, el.lon);
      if (x < rect.minX || x > rect.maxX || z < rect.minZ || z > rect.maxZ) continue;
      if (tags.natural === 'tree') trees.push(r1(x), r1(z));
      else if (tags.place && tags.name) places.push({ n: tags.name, k: tags.place, x: r1(x), z: r1(z) });
      continue;
    }

    if (el.type === 'relation') {
      const outers = assembleRings(
        el.members.filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry).map((m) => toPts(m.geometry))
      );
      const inners = assembleRings(
        el.members.filter((m) => m.type === 'way' && m.role === 'inner' && m.geometry).map((m) => toPts(m.geometry))
      );
      for (const outer of outers) {
        if (tags.building) {
          pushBuilding(outer, tags);
        } else if (tags.natural === 'water') {
          const mine = inners.filter((inner) => pointInRing(inner[0], outer));
          pushArea(water, outer, mine, tags.name ? { n: tags.name } : {});
        }
      }
      continue;
    }

    if (el.type !== 'way' || !el.geometry) continue;
    const pts = toPts(el.geometry);
    const g0 = el.geometry[0];
    const gN = el.geometry[el.geometry.length - 1];
    const closed = pts.length >= 4 && g0 && gN && g0.lat === gN.lat && g0.lon === gN.lon;

    if (tags.highway) {
      const kind = roadKind(tags.highway);
      if (!kind) continue;
      if (tags.area === 'yes' && closed) {
        pushArea(green, pts, [], { k: 'plaza' });
        continue;
      }
      const lanes = parseNumber(tags.lanes);
      const width = parseNumber(tags.width);
      let w = ROAD_WIDTH[kind];
      if (width && width > 1 && width < 40) w = width;
      else if (lanes && lanes >= 1 && lanes <= 8 && !['footway', 'path', 'steps', 'cycleway'].includes(kind)) {
        w = Math.max(w * 0.8, lanes * 3.3);
      }
      for (const piece of clipPolyline(pts, rect)) {
        const simplified = simplify(dedupe(piece), 0.25);
        if (simplified.length < 2) continue;
        const road = { k: kind, w: r1(w), s: surfaceCode(tags, kind), p: flat(simplified) };
        if (tags.name) road.n = tags.name;
        if (tags.oneway === 'yes' || tags.oneway === '1' || tags.junction === 'roundabout') road.o = 1;
        if (tags.bridge && tags.bridge !== 'no') road.br = 1;
        if (tags.tunnel && tags.tunnel !== 'no') road.tu = 1;
        if (tags.highway.endsWith('_link')) road.lk = 1;
        roads.push(road);
      }
      continue;
    }

    if (tags.building) {
      if (closed) pushBuilding(pts, tags);
      continue;
    }

    if (tags.natural === 'water' || tags.water) {
      if (closed) pushArea(water, pts, [], tags.name ? { n: tags.name } : {});
      continue;
    }

    if (tags.waterway) {
      const w = WATERWAY_WIDTH[tags.waterway] || 3;
      for (const piece of clipPolyline(pts, rect)) {
        const simplified = simplify(dedupe(piece), 0.4);
        if (simplified.length >= 2) waterways.push({ w, p: flat(simplified), ...(tags.name ? { n: tags.name } : {}) });
      }
      continue;
    }

    if (tags.railway === 'rail') {
      for (const piece of clipPolyline(pts, rect)) {
        const simplified = simplify(dedupe(piece), 0.3);
        if (simplified.length >= 2) rails.push(flat(simplified));
      }
      continue;
    }

    const gk = greenKind(tags);
    if (gk && closed) pushArea(green, pts, [], { k: gk, ...(tags.name ? { n: tags.name } : {}) });
  }

  const spawn = proj.toXZ(sector.spawn.lat, sector.spawn.lon);
  const output = {
    id: sectorId,
    name: sector.name,
    attribution: '© contributeurs OpenStreetMap (ODbL) · Relief SRTM (NASA) via OpenTopoData',
    generatedAt: new Date().toISOString().slice(0, 10),
    bbox,
    origin: { lat: proj.lat0, lon: proj.lon0, mLat: r1(proj.mLat), mLon: r1(proj.mLon) },
    extent: { halfW: r1(halfW), halfH: r1(halfH) },
    spawn: { x: r1(spawn[0]), z: r1(spawn[1]), ...(sector.spawn.road ? { road: sector.spawn.road } : {}) },
    terrain: { x0: r1(tx0), z0: r1(tz0), step: TERRAIN_STEP_M, cols, rows, base, h: heights },
    roads,
    buildings,
    water,
    waterways,
    green,
    rails,
    trees,
    places
  };

  await mkdir(OUT_DIR, { recursive: true });
  const outFile = path.join(OUT_DIR, `${sectorId}.json`);
  const json = JSON.stringify(output);
  await writeFile(outFile, json);

  const maxH = Math.max(...heights) / 10;
  console.log(`  Rues : ${roads.length} tronçons · Bâtiments : ${buildings.length} · Plans d'eau : ${water.length}`);
  console.log(`  Espaces verts/places : ${green.length} · Cours d'eau : ${waterways.length} · Voies ferrées : ${rails.length}`);
  console.log(`  Arbres : ${trees.length / 2} · Quartiers nommés : ${places.length}`);
  console.log(`  Relief : ${cols}×${rows} points, altitude ${base} → ${Math.round(base + maxH)} m`);
  console.log(`  → ${path.relative(ROOT, outFile)} (${(json.length / 1024).toFixed(0)} Ko)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
