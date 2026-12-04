/**
 * Secteurs de « carte réelle » d'Antananarivo, générés depuis OpenStreetMap + relief SRTM
 * par `node scripts/fetch-osm-sector.mjs <secteur>`.
 *
 * Repère : mètres, origine au centre du secteur, x = est, z = sud (le nord est vers -z), y = altitude
 * relative à `terrain.base`.
 */

export type RoadKind =
  | 'motorway'
  | 'trunk'
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'unclassified'
  | 'residential'
  | 'living_street'
  | 'service'
  | 'track'
  | 'pedestrian'
  | 'footway'
  | 'path'
  | 'steps'
  | 'cycleway';

/** a = bitume, c = pavés, l = latérite / terre, p = dallage piéton */
export type SurfaceCode = 'a' | 'c' | 'l' | 'p';

export interface SectorRoad {
  k: RoadKind;
  /** Largeur de chaussée (m) */
  w: number;
  s: SurfaceCode;
  /** Polyligne aplatie [x0, z0, x1, z1, ...] */
  p: number[];
  n?: string;
  /** Sens unique */
  o?: 1;
  /** Pont */
  br?: 1;
  /** Tunnel */
  tu?: 1;
  /** Bretelle */
  lk?: 1;
}

export interface SectorBuilding {
  /** Hauteur des murs (m) */
  h: number;
  /** Contour ouvert, aire signée positive dans le repère (x, z) */
  p: number[];
  k?: string;
  lv?: number;
  n?: string;
  c?: string;
  rc?: string;
}

export interface SectorArea {
  p: number[];
  holes?: number[][];
  k?: string;
  n?: string;
}

export interface SectorWaterway {
  w: number;
  p: number[];
  n?: string;
}

export interface SectorPlace {
  n: string;
  k: string;
  x: number;
  z: number;
}

export interface SectorTerrain {
  x0: number;
  z0: number;
  step: number;
  cols: number;
  rows: number;
  /** Altitude (m) correspondant à y = 0 */
  base: number;
  /** Altitudes en décimètres au-dessus de `base`, ligne par ligne (z croissant) */
  h: number[];
}

export interface SectorData {
  id: string;
  name: string;
  attribution: string;
  generatedAt: string;
  bbox: { south: number; west: number; north: number; east: number };
  origin: { lat: number; lon: number; mLat: number; mLon: number };
  extent: { halfW: number; halfH: number };
  /** Point de départ ; `road` = nom OSM de la rue sur laquelle se caler */
  spawn: { x: number; z: number; road?: string };
  terrain: SectorTerrain;
  roads: SectorRoad[];
  buildings: SectorBuilding[];
  water: SectorArea[];
  waterways: SectorWaterway[];
  green: SectorArea[];
  rails: number[][];
  /** Arbres isolés [x0, z0, x1, z1, ...] */
  trees: number[];
  places: SectorPlace[];
}

export interface SectorEntry {
  id: string;
  name: string;
  load: () => Promise<SectorData>;
}

export const REAL_MAP_SECTORS: SectorEntry[] = [
  {
    id: 'centre-ville',
    name: 'Centre-ville — Analakely · Anosy · Mahamasina',
    // `?raw` : le JSON est parsé à l'exécution (rapide) plutôt que typé par TypeScript (lent).
    load: () =>
      import('../../data/sectors/centre-ville.json?raw').then(
        (m) => JSON.parse(m.default) as SectorData
      )
  }
];

/** Mètres locaux → GPS */
export function sectorToLatLon(data: SectorData, x: number, z: number): { lat: number; lon: number } {
  return {
    lat: data.origin.lat - z / data.origin.mLat,
    lon: data.origin.lon + x / data.origin.mLon
  };
}

/** GPS → mètres locaux */
export function latLonToSector(data: SectorData, lat: number, lon: number): { x: number; z: number } {
  return {
    x: (lon - data.origin.lon) * data.origin.mLon,
    z: -(lat - data.origin.lat) * data.origin.mLat
  };
}
