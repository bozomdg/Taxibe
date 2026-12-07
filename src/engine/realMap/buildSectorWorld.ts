import * as THREE from 'three';
import { createWaterMaterial } from '../proceduralTextures';
import { leafCrown, leafMaterial } from '../streetProps';
import type { RoadKind, SectorArea, SectorData, SectorRoad } from './sectors';
import { Terrain } from './terrain';
import {
  addRibbon,
  ChunkedAccumulator,
  flatRingArea,
  makeRng,
  MeshAccumulator,
  pointInFlatRing,
  PolygonIndex,
  SegmentIndex,
  type CollisionResult
} from './geometryUtils';
import {
  createAsphaltGrainTexture,
  createCobbleTexture,
  createDashTexture,
  createFacadeTexture,
  createGroundDetailTexture,
  createLateriteGroundTexture,
  createPavingTexture,
  createRailTexture,
  createSignTexture,
  createStepsTexture
} from './realMapTextures';

export type DriveSurface = 'asphalt' | 'cobble' | 'laterite';
export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';

export interface MiniMapData {
  /** Carte sans texte (mini-carte tournante) */
  base: HTMLCanvasElement;
  /** Carte avec noms de quartiers (grande carte) */
  labeled: HTMLCanvasElement;
  pxPerM: number;
  minX: number;
  minZ: number;
}

export interface SectorWorld {
  group: THREE.Group;
  data: SectorData;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  spawn: { x: number; z: number; heading: number };
  minimap: MiniMapData;
  heightAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): DriveSurface;
  roadAt(x: number, z: number): SectorRoad | null;
  placeAt(x: number, z: number): string;
  landmarkNear(x: number, z: number, radius: number): string | null;
  pushCircle(x: number, z: number, r: number): CollisionResult;
  /** Point le plus proche sur une rue carrossable, avec un cap aligné sur la rue */
  snapToRoad(x: number, z: number): { x: number; z: number; heading: number } | null;
  dispose(): void;
}

/** Altitude relative sous laquelle les plaines hors secteur sont peintes en rizières */
const PADDY_MAX_Y = 7;
const MAJOR: RoadKind[] = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const NON_DRIVABLE: RoadKind[] = ['footway', 'path', 'steps', 'cycleway'];
const PATH_KINDS: RoadKind[] = ['footway', 'path', 'steps', 'cycleway', 'pedestrian'];

function roadLayer(k: RoadKind): 1 | 2 | 3 {
  if (MAJOR.includes(k)) return 3;
  if (PATH_KINDS.includes(k)) return 1;
  return 2;
}

export const ROAD_KIND_LABEL: Record<RoadKind, string> = {
  motorway: 'Voie rapide',
  trunk: 'Route nationale',
  primary: 'Grand axe',
  secondary: 'Avenue',
  tertiary: 'Rue',
  unclassified: 'Rue',
  residential: 'Rue de quartier',
  living_street: 'Ruelle',
  service: 'Voie de service',
  track: 'Piste en terre',
  pedestrian: 'Rue piétonne',
  footway: 'Trottoir / sentier',
  path: 'Sentier',
  steps: 'Escaliers',
  cycleway: 'Piste'
};

// Palettes d'Antananarivo : briques, enduits ocre/crème, tôles rouillées et tuiles
const HOUSE_WALLS = [0xb5532f, 0xc96f45, 0xe3d3b5, 0xd8b98a, 0xe9e1d3, 0xcf8f73, 0xd9c36f, 0xa9c1cf, 0xc2673e];
const CIVIC_WALLS = [0xe9e4da, 0xd8d2c6, 0xcfc6b5, 0xe8dcc0, 0xbfc5c9, 0xe4d5b7];
const CHURCH_WALLS = [0xa9472a, 0xc9b9a0, 0xb65a35];
const PITCHED_ROOFS = [0x8b3f2a, 0x9c4a2f, 0x7a3a26, 0x6f6f72, 0x8a5a3c, 0x5b3b2c, 0xa0522d];
const FLAT_ROOFS = [0x8f8a82, 0x7d786f, 0x9a948a, 0x6e6a63, 0x8b4a2f];
const CIVIC_KINDS = new Set([
  'apartments',
  'commercial',
  'office',
  'retail',
  'hotel',
  'public',
  'government',
  'civic',
  'hospital',
  'school',
  'university',
  'train_station',
  'stadium',
  'industrial',
  'warehouse',
  'gymnasium'
]);
const PITCH_KINDS = new Set([undefined, 'house', 'residential', 'detached', 'hut', 'church', 'chapel', 'school', 'semidetached_house', 'terrace']);

const GROUND_COLORS: Record<string, string> = {
  park: '#5a8a3a',
  grass: '#6e9b46',
  wood: '#3e6a2f',
  scrub: '#6b7d3c',
  pitch: '#4c9846',
  stadium: '#8a877e',
  play: '#8a9d5c',
  cemetery: '#7a8a5a',
  paddy: '#6aa84f',
  parking: '#6f6b66',
  plaza: '#b2a798',
  rail: '#6e655a'
};

const MAP_COLORS: Record<string, string> = {
  park: '#b9d99a',
  grass: '#c6e0a6',
  wood: '#9cc887',
  scrub: '#c7d9a0',
  pitch: '#aedb9b',
  stadium: '#d9d4ca',
  play: '#cfe3b0',
  cemetery: '#c2d4b0',
  paddy: '#cfe8a8',
  parking: '#e2ddd6',
  plaza: '#ece4d8',
  rail: '#ddd6cc'
};

function safeColor(css: string | undefined, fallback: number): THREE.Color {
  const c = new THREE.Color(fallback);
  if (!css) return c;
  try {
    const parsed = new THREE.Color();
    parsed.setStyle(css.replace(/\s/g, ''), THREE.SRGBColorSpace);
    return parsed;
  } catch {
    return c;
  }
}

function polygonPath(ctx: CanvasRenderingContext2D, flat: number[], tx: (x: number) => number, tz: (z: number) => number) {
  ctx.moveTo(tx(flat[0]), tz(flat[1]));
  for (let k = 2; k < flat.length; k += 2) ctx.lineTo(tx(flat[k]), tz(flat[k + 1]));
  ctx.closePath();
}

function polylinePath(ctx: CanvasRenderingContext2D, flat: number[], tx: (x: number) => number, tz: (z: number) => number) {
  ctx.moveTo(tx(flat[0]), tz(flat[1]));
  for (let k = 2; k < flat.length; k += 2) ctx.lineTo(tx(flat[k]), tz(flat[k + 1]));
}

function areaPath(ctx: CanvasRenderingContext2D, a: SectorArea, tx: (x: number) => number, tz: (z: number) => number) {
  ctx.beginPath();
  polygonPath(ctx, a.p, tx, tz);
  a.holes?.forEach((h) => polygonPath(ctx, h, tx, tz));
}

/**
 * Construit tout le secteur réel : relief, sol, rues, bâtiments, lac, arbres, quartiers voisins.
 */
export function buildSectorWorld(data: SectorData, quality: QualityTier): SectorWorld {
  const group = new THREE.Group();
  group.name = `sector:${data.id}`;
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  const { halfW, halfH } = data.extent;
  const bounds = { minX: -halfW + 3, maxX: halfW - 3, minZ: -halfH + 3, maxZ: halfH - 3 };
  const lowEnd = quality === 'low' || quality === 'medium';

  // ------------------------------------------------------------------ Relief
  const terrain = new Terrain(data.terrain, lowEnd ? 12 : 10);
  const waterLevels: number[] = [];
  const bigWater: SectorArea[] = [];
  for (const w of data.water) {
    if (Math.abs(flatRingArea(w.p)) < 2500) continue;
    waterLevels.push(terrain.carveWater(w.p, w.holes));
    bigWater.push(w);
  }
  const heightAt = (x: number, z: number) => terrain.heightAt(x, z);

  // --------------------------------------------------------------- Index
  const obstacles = new PolygonIndex(16);
  const roadIndex = new SegmentIndex<SectorRoad>(24);
  for (const road of data.roads) {
    if (road.tu) continue;
    roadIndex.addPolyline(road.p, road.w / 2 + 0.8, road);
  }
  bigWater.forEach((w) => obstacles.add(w.p));

  // ---------------------------------------------------------- Sol peint
  const groundTexSize = lowEnd ? 2048 : 4096;
  const groundCanvas = document.createElement('canvas');
  groundCanvas.width = groundTexSize;
  groundCanvas.height = groundTexSize;
  {
    const ctx = groundCanvas.getContext('2d')!;
    const sx = groundTexSize / terrain.width;
    const sz = groundTexSize / terrain.depth;
    const tx = (x: number) => (x - terrain.x0) * sx;
    const tz = (z: number) => (z - terrain.z0) * sz;
    const m = (meters: number) => meters * (sx + sz) * 0.5;

    // Terre battue urbaine : brun grisé, taches de latérite rouge, d'herbe et de béton
    ctx.fillStyle = '#7a6656';
    ctx.fillRect(0, 0, groundTexSize, groundTexSize);
    const rng = makeRng(101);
    const blotch = ['rgba(150,78,48,0.35)', 'rgba(96,112,60,0.32)', 'rgba(128,122,112,0.35)', 'rgba(160,112,78,0.22)'];
    for (let i = 0; i < 4500; i++) {
      ctx.fillStyle = blotch[i % blotch.length];
      ctx.beginPath();
      ctx.ellipse(rng() * groundTexSize, rng() * groundTexSize, m(3 + rng() * 14), m(2 + rng() * 9), rng() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    // Plaines basses hors secteur = rizières
    const cell = 8;
    for (let py = 0; py < groundTexSize; py += cell) {
      for (let px = 0; px < groundTexSize; px += cell) {
        const x = terrain.x0 + (px + cell / 2) / sx;
        const z = terrain.z0 + (py + cell / 2) / sz;
        const inside = x > -halfW && x < halfW && z > -halfH && z < halfH;
        if (!inside && heightAt(x, z) < PADDY_MAX_Y) {
          ctx.fillStyle = (Math.floor(px / 40) + Math.floor(py / 30)) % 3 === 0 ? '#5f9a45' : '#6aa84f';
          ctx.fillRect(px, py, cell, cell);
        }
      }
    }
    // Espaces verts, places, parkings
    for (const g of data.green) {
      ctx.fillStyle = GROUND_COLORS[g.k ?? 'grass'] ?? GROUND_COLORS.grass;
      areaPath(ctx, g, tx, tz);
      ctx.fill('evenodd');
      if (g.k === 'pitch') {
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        ctx.lineWidth = m(0.6);
        ctx.stroke();
      }
    }
    // Petits plans d'eau (les grands ont leur propre surface)
    ctx.fillStyle = '#2c5577';
    for (const w of data.water) {
      if (bigWater.includes(w)) continue;
      areaPath(ctx, w, tx, tz);
      ctx.fill('evenodd');
    }
    // Trottoirs sous les rues
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const road of data.roads) {
      if (road.tu || PATH_KINDS.includes(road.k)) continue;
      ctx.strokeStyle = '#a39b90';
      ctx.lineWidth = m(road.w + (MAJOR.includes(road.k) ? 4 : 2.4));
      ctx.beginPath();
      polylinePath(ctx, road.p, tx, tz);
      ctx.stroke();
    }
    // Ombre portée au pied des bâtiments
    ctx.fillStyle = 'rgba(38,28,22,0.55)';
    ctx.strokeStyle = 'rgba(38,28,22,0.28)';
    ctx.lineWidth = m(2.2);
    for (const b of data.buildings) {
      if (b.k === 'roof') continue;
      ctx.beginPath();
      polygonPath(ctx, b.p, tx, tz);
      ctx.fill();
      ctx.stroke();
    }
  }
  const groundTex = track(new THREE.CanvasTexture(groundCanvas));
  groundTex.colorSpace = THREE.SRGBColorSpace;
  groundTex.anisotropy = 8;
  groundTex.generateMipmaps = true;
  groundTex.minFilter = THREE.LinearMipmapLinearFilter;

  const terrainGeo = track(terrain.buildGeometry());
  const terrainMat = track(new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.97 }));
  const detailTex = track(createGroundDetailTexture());
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.detailMap = { value: detailTex };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDetailUv;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvDetailUv = (modelMatrix * vec4(transformed, 1.0)).xz / 5.0;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDetailUv;\nuniform sampler2D detailMap;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 dNear = texture2D(detailMap, vDetailUv).rgb;
          vec3 dFar = texture2D(detailMap, vDetailUv * 0.13).rgb;
          diffuseColor.rgb *= mix(vec3(1.0), dNear * dFar * 4.0, 0.6);
        }`
      );
  };
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.name = 'terrain';
  group.add(terrainMesh);

  // ---------------------------------------------------------------- Rues
  const roadTextures = {
    a: track(createAsphaltGrainTexture()),
    c: track(createCobbleTexture()),
    l: track(createLateriteGroundTexture()),
    p: track(createPavingTexture()),
    s: track(createStepsTexture()),
    r: track(createRailTexture()),
    m: track(createDashTexture())
  };
  const roadMaterials: Record<string, THREE.Material> = {};
  const layered = (key: string, layer: number, map: THREE.Texture, extra: THREE.MeshStandardMaterialParameters = {}) => {
    roadMaterials[key] = track(
      new THREE.MeshStandardMaterial({
        map,
        roughness: 0.92,
        polygonOffset: true,
        polygonOffsetFactor: -layer,
        polygonOffsetUnits: -layer * 2,
        ...extra
      })
    );
  };
  for (const layer of [1, 2, 3]) {
    layered(`a${layer}`, layer, roadTextures.a);
    layered(`c${layer}`, layer, roadTextures.c);
    layered(`l${layer}`, layer, roadTextures.l);
    layered(`p${layer}`, layer, roadTextures.p);
    layered(`s${layer}`, layer, roadTextures.s);
  }
  layered('rail', 1, roadTextures.r);
  layered('mark', 4, roadTextures.m, { transparent: true, alphaTest: 0.4, depthWrite: false, roughness: 0.6 });
  layered('ww', 1, roadTextures.a, {
    map: null,
    color: 0x2f5f80,
    roughness: 0.15,
    metalness: 0.35
  });

  const TEX_SCALE: Record<string, number> = { a: 7, c: 2.4, l: 6, p: 2.2, s: 0 };
  const roadAcc = new ChunkedAccumulator(256);
  const tunnelPieces: SectorRoad[] = [];
  for (const road of data.roads) {
    if (road.tu) {
      tunnelPieces.push(road);
      continue;
    }
    const layer = roadLayer(road.k);
    const surf = road.k === 'steps' ? 's' : road.s;
    addRibbon(roadAcc, `${surf}${layer}`, road.p, heightAt, {
      width: road.w,
      lift: 0.07,
      texScale: TEX_SCALE[surf],
      caps: layer >= 2,
      maxStep: 4
    });
    if (layer === 3 && !road.o && road.w >= 7 && road.s === 'a') {
      addRibbon(roadAcc, 'mark', road.p, heightAt, { width: 0.18, lift: 0.1, texScale: 6, maxStep: 4 });
    }
  }
  for (const rail of data.rails) {
    addRibbon(roadAcc, 'rail', rail, heightAt, { width: 3.2, lift: 0.06, texScale: 0, maxStep: 4 });
  }
  for (const ww of data.waterways) {
    addRibbon(roadAcc, 'ww', ww.p, heightAt, { width: ww.w, lift: 0.04, texScale: 0, maxStep: 5 });
  }
  roadAcc.build(roadMaterials, group, { receiveShadow: true, computeNormals: true });

  // ------------------------------------------------------- Plans d'eau
  const waterMat = track(createWaterMaterial(0x1b4560, 1 / 20, 1 / 20));
  bigWater.forEach((w, idx) => {
    const shape = new THREE.Shape();
    for (let k = 0; k < w.p.length; k += 2) {
      if (k === 0) shape.moveTo(w.p[k], -w.p[k + 1]);
      else shape.lineTo(w.p[k], -w.p[k + 1]);
    }
    w.holes?.forEach((h) => {
      const path = new THREE.Path();
      for (let k = 0; k < h.length; k += 2) {
        if (k === 0) path.moveTo(h[k], -h[k + 1]);
        else path.lineTo(h[k], -h[k + 1]);
      }
      shape.holes.push(path);
    });
    const geo = track(new THREE.ShapeGeometry(shape));
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, waterMat);
    mesh.position.y = waterLevels[idx];
    mesh.receiveShadow = true;
    mesh.name = w.n ? `eau:${w.n}` : 'eau';
    group.add(mesh);
  });

  // ------------------------------------------------------------ Bâtiments
  const facadeTex = track(createFacadeTexture());
  const buildingMaterials: Record<string, THREE.Material> = {
    wall: track(new THREE.MeshStandardMaterial({ map: facadeTex, vertexColors: true, roughness: 0.88 })),
    roof: track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide }))
  };
  const buildingAcc = new ChunkedAccumulator(256);
  const named: { n: string; x: number; z: number }[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const down = new THREE.Vector3(0, -1, 0);
  const facing = new THREE.Vector3();

  data.buildings.forEach((b, bi) => {
    const ring = b.p;
    const n = ring.length / 2;
    if (n < 3) return;
    const rng = makeRng(bi * 7919 + 17);
    let gMin = Infinity;
    let gMax = -Infinity;
    let cx = 0;
    let cz = 0;
    for (let k = 0; k < ring.length; k += 2) {
      const h = heightAt(ring[k], ring[k + 1]);
      gMin = Math.min(gMin, h);
      gMax = Math.max(gMax, h);
      cx += ring[k];
      cz += ring[k + 1];
    }
    cx /= n;
    cz /= n;
    if (b.n) named.push({ n: b.n, x: cx, z: cz });

    const kind = b.k;
    const isCanopy = kind === 'roof';
    const civic = kind !== undefined && CIVIC_KINDS.has(kind);
    const church = kind === 'church' || kind === 'cathedral' || kind === 'chapel';
    const wallPalette = church ? CHURCH_WALLS : civic ? CIVIC_WALLS : HOUSE_WALLS;
    const wallColor = safeColor(b.c, wallPalette[Math.floor(rng() * wallPalette.length)]);
    const tagged = b.lv !== undefined;
    const H = Math.max(2.6, b.h * (tagged ? 1 : 0.88 + rng() * 0.3));
    // Sur les pentes de Tana, la hauteur se compte depuis le milieu du terrain : la façade aval
    // est plus haute, la façade amont garde au moins un étage.
    const yTop = Math.max(gMax + 2.6, (gMin + gMax) / 2 + H);
    const yBottom = gMin - 0.8;
    // Travée de façade : plus large pour les maisons que pour les immeubles
    const bay = civic || church ? 3.2 : 4.3;
    const acc = (key: 'wall' | 'roof') => buildingAcc.get(cx, cz, key);

    const area = flatRingArea(ring);
    const orient = area >= 0 ? 1 : -1;

    if (isCanopy) {
      // Auvent (marché, station) : toit plat sur poteaux, pas de murs ni de collision
      const roofColor = safeColor(b.rc, FLAT_ROOFS[Math.floor(rng() * FLAT_ROOFS.length)]);
      addFlatRoof(acc('roof'), ring, yTop, roofColor, up);
      addFlatRoof(acc('roof'), ring, yTop - 0.25, roofColor, down);
      return;
    }
    obstacles.add(ring);

    // Murs
    const walls = acc('wall');
    let perim = 0;
    const vB = (yBottom - gMin) / 3;
    const vT = (yTop - gMin) / 3;
    for (let k = 0; k < n; k++) {
      const ax = ring[k * 2];
      const az = ring[k * 2 + 1];
      const bx = ring[((k + 1) % n) * 2];
      const bz = ring[((k + 1) % n) * 2 + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      // Normale extérieure selon l'orientation du contour
      const onx = (orient * dz) / len;
      const onz = (-orient * dx) / len;
      const u0 = perim / bay;
      const u1 = (perim + len) / bay;
      perim += len;
      const b0 = walls.vertex(ax, yBottom, az, onx, 0, onz, u0, vB, wallColor);
      const b1 = walls.vertex(bx, yBottom, bz, onx, 0, onz, u1, vB, wallColor);
      const t1 = walls.vertex(bx, yTop, bz, onx, 0, onz, u1, vT, wallColor);
      const t0 = walls.vertex(ax, yTop, az, onx, 0, onz, u0, vT, wallColor);
      // (b0, b1, t1) a pour normale (-dz, 0, dx)
      if (-dz * onx + dx * onz > 0) {
        walls.tri(b0, b1, t1);
        walls.tri(b0, t1, t0);
      } else {
        walls.tri(b0, t1, b1);
        walls.tri(b0, t0, t1);
      }
    }

    // Toit
    const roofs = acc('roof');
    const absArea = Math.abs(area);
    let pitched = false;
    if (n === 4 && H <= 11 && absArea < 420 && PITCH_KINDS.has(kind) && rng() < 0.85) {
      pitched = isRoughlyRectangular(ring);
    }
    if (pitched) {
      const roofColor = safeColor(b.rc, PITCHED_ROOFS[Math.floor(rng() * PITCHED_ROOFS.length)]);
      addPitchedRoof(roofs, ring, yTop, roofColor, wallColor, rng() < 0.55, 0.38 + rng() * 0.2, { facing, up, cx, cz });
    } else {
      const roofColor = safeColor(b.rc, FLAT_ROOFS[Math.floor(rng() * FLAT_ROOFS.length)]);
      addFlatRoof(roofs, ring, yTop, roofColor, up);
    }
  });
  buildingAcc.build(buildingMaterials, group, { castShadow: true, receiveShadow: true });

  // ------------------------------------------------------ Entrées de tunnels
  const portalMat = track(new THREE.MeshStandardMaterial({ color: 0x6f6a62, roughness: 0.92 }));
  const darkMat = track(new THREE.MeshBasicMaterial({ color: 0x0c0a09 }));
  const barrierMat = track(new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.6 }));
  const portalDone: { x: number; z: number }[] = [];
  for (const t of tunnelPieces) {
    const n = t.p.length / 2;
    if (n < 2) continue;
    const ends: [number, number, number, number][] = [
      [t.p[0], t.p[1], t.p[2], t.p[3]],
      [t.p[(n - 1) * 2], t.p[(n - 1) * 2 + 1], t.p[(n - 2) * 2], t.p[(n - 2) * 2 + 1]]
    ];
    for (const [ex, ez, ix, iz] of ends) {
      if (ex < -halfW + 5 || ex > halfW - 5 || ez < -halfH + 5 || ez > halfH - 5) continue;
      if (portalDone.some((p) => Math.hypot(p.x - ex, p.z - ez) < 12)) continue;
      portalDone.push({ x: ex, z: ez });
      const dirX = ix - ex;
      const dirZ = iz - ez;
      const dl = Math.hypot(dirX, dirZ) || 1;
      const heading = Math.atan2(dirX / dl, dirZ / dl);
      const w = Math.max(7, t.w + 1);
      const portal = new THREE.Group();
      const y = heightAt(ex, ez);
      portal.position.set(ex, y, ez);
      portal.rotation.y = heading;
      const facade = new THREE.Mesh(track(new THREE.BoxGeometry(w + 7, 8.5, 2.2)), portalMat);
      facade.position.set(0, 3.6, 1.6);
      facade.castShadow = true;
      const opening = new THREE.Mesh(track(new THREE.PlaneGeometry(w, 5.2)), darkMat);
      opening.position.set(0, 2.6, 0.45);
      opening.rotation.y = Math.PI;
      const bar = new THREE.Mesh(track(new THREE.BoxGeometry(w, 0.35, 0.35)), barrierMat);
      bar.position.set(0, 1.1, 0.1);
      portal.add(facade, opening, bar);
      const signTex = track(createSignTexture(`${t.n ?? 'Tunnel'} — fermé`));
      const signMat = track(new THREE.MeshBasicMaterial({ map: signTex }));
      const sign = new THREE.Mesh(track(new THREE.PlaneGeometry(Math.min(w + 4, 12), 2.1)), signMat);
      sign.position.set(0, 6.2, 0.35);
      sign.rotation.y = Math.PI;
      portal.add(sign);
      group.add(portal);
      // Collision : bande en travers de l'entrée
      const fx = Math.sin(heading);
      const fz = Math.cos(heading);
      const lx = fz;
      const lz = -fx;
      const hw = (w + 7) / 2;
      obstacles.add([
        ex + lx * hw, ez + lz * hw,
        ex + lx * hw + fx * 3, ez + lz * hw + fz * 3,
        ex - lx * hw + fx * 3, ez - lz * hw + fz * 3,
        ex - lx * hw, ez - lz * hw
      ]);
    }
  }

  // --------------------------------------------------------------- Arbres
  const treeSpots: { x: number; z: number; s: number; violet: boolean }[] = [];
  const treeCap = quality === 'low' ? 1200 : quality === 'medium' ? 2200 : 4000;
  const treeRng = makeRng(777);
  const tryTree = (x: number, z: number, s: number) => {
    if (treeSpots.length >= treeCap) return;
    if (x < -halfW || x > halfW || z < -halfH || z > halfH) return;
    if (obstacles.isBlocked(x, z, 1.2)) return;
    if (roadIndex.query(x, z)) return;
    treeSpots.push({ x, z, s, violet: treeRng() < 0.28 });
  };
  for (let k = 0; k < data.trees.length; k += 2) tryTree(data.trees[k], data.trees[k + 1], 0.9 + treeRng() * 0.4);
  const density: Record<string, number> = { park: 90, wood: 45, scrub: 140, grass: 320, cemetery: 220, play: 260 };
  for (const g of data.green) {
    const per = density[g.k ?? ''];
    if (!per) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k < g.p.length; k += 2) {
      minX = Math.min(minX, g.p[k]);
      maxX = Math.max(maxX, g.p[k]);
      minZ = Math.min(minZ, g.p[k + 1]);
      maxZ = Math.max(maxZ, g.p[k + 1]);
    }
    const count = Math.min(400, Math.round(Math.abs(flatRingArea(g.p)) / per));
    for (let i = 0; i < count * 2 && treeSpots.length < treeCap; i++) {
      const x = minX + treeRng() * (maxX - minX);
      const z = minZ + treeRng() * (maxZ - minZ);
      if (pointInFlatRing(x, z, g.p)) tryTree(x, z, 0.8 + treeRng() * 0.6);
    }
  }
  // Alignements sur les grands axes (jacarandas d'Analakely)
  for (const road of data.roads) {
    if (roadLayer(road.k) !== 3 || road.tu) continue;
    let acc = 0;
    for (let k = 2; k < road.p.length; k += 2) {
      const ax = road.p[k - 2];
      const az = road.p[k - 1];
      const dx = road.p[k] - ax;
      const dz = road.p[k + 1] - az;
      const len = Math.hypot(dx, dz);
      if (len < 1) continue;
      for (let d = (22 - acc) % 22; d < len; d += 22) {
        if (treeRng() > 0.45) continue;
        const side = treeRng() < 0.5 ? 1 : -1;
        const off = road.w / 2 + 2.3;
        tryTree(ax + (dx / len) * d + (dz / len) * off * side, az + (dz / len) * d - (dx / len) * off * side, 0.85 + treeRng() * 0.3);
      }
      acc = (acc + len) % 22;
    }
  }
  if (treeSpots.length) {
    const trunkGeo = track(new THREE.CylinderGeometry(0.18, 0.3, 3.4, 6));
    trunkGeo.translate(0, 1.7, 0);
    const crownGeo = track(
      leafCrown([[0, 4.6, 0, 2.3], [1.2, 4.1, 0.7, 1.7], [-1.15, 4.3, -0.7, 1.8], [0.4, 5.3, -0.75, 1.5]], 18, 1.7, [1.15, 0.8])
    );
    const trunkMat = track(new THREE.MeshStandardMaterial({ color: 0x4a3525, roughness: 0.92 }));
    const crownMat = track(leafMaterial());
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const greens = [0x4f7a3a, 0x3f6b30, 0x5d8a44, 0x6b8f3f];
    const violets = [0x8b6fd6, 0x7c5cc4, 0x9a7be0];
    // Un lot par carré de 300 m : les arbres hors écran ne sont pas dessinés
    const lots = new Map<string, typeof treeSpots>();
    for (const t of treeSpots) {
      const key = `${Math.floor(t.x / 300)},${Math.floor(t.z / 300)}`;
      lots.set(key, [...(lots.get(key) ?? []), t]);
    }
    for (const spots of lots.values()) {
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
      const crownMesh = new THREE.InstancedMesh(crownGeo, crownMat, spots.length);
      spots.forEach((t, i) => {
        dummy.position.set(t.x, heightAt(t.x, t.z) - 0.1, t.z);
        dummy.rotation.set(0, i * 1.37, 0);
        dummy.scale.setScalar(t.s);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);
        crownMesh.setMatrixAt(i, dummy.matrix);
        crownMesh.setColorAt(i, col.setHex(t.violet ? violets[i % violets.length] : greens[i % greens.length]));
      });
      trunkMesh.castShadow = true;
      crownMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      crownMesh.receiveShadow = true;
      group.add(trunkMesh, crownMesh);
    }
  }

  // ------------------------------------- Quartiers voisins (hors secteur)
  {
    const fillerCap = quality === 'low' ? 4000 : quality === 'medium' ? 8000 : 14000;
    const spots: { x: number; z: number; w: number; d: number; h: number; yaw: number }[] = [];
    const rng = makeRng(4242);
    const stepF = 13;
    const xMin = terrain.x0 + 20;
    const xMax = terrain.x0 + terrain.width - 20;
    const zMin = terrain.z0 + 20;
    const zMax = terrain.z0 + terrain.depth - 20;
    for (let z = zMin; z < zMax; z += stepF) {
      for (let x = xMin; x < xMax; x += stepF) {
        const px = x + (rng() - 0.5) * 6;
        const pz = z + (rng() - 0.5) * 6;
        if (px > -halfW - 4 && px < halfW + 4 && pz > -halfH - 4 && pz < halfH + 4) continue;
        if (rng() > 0.6 || heightAt(px, pz) < PADDY_MAX_Y) continue;
        if (spots.length >= fillerCap) break;
        const big = rng() < 0.08;
        spots.push({
          x: px,
          z: pz,
          w: big ? 10 + rng() * 8 : 5 + rng() * 5,
          d: big ? 10 + rng() * 10 : 5 + rng() * 6,
          h: big ? 9 + rng() * 9 : 3.2 + rng() * 4,
          yaw: Math.sin(px * 0.004) * 0.8 + Math.cos(pz * 0.0035) * 0.7 + (rng() - 0.5) * 0.25
        });
      }
    }
    if (spots.length) {
      const bodyGeo = track(new THREE.BoxGeometry(1, 1, 1));
      bodyGeo.translate(0, 0.5, 0);
      const roofGeo = track(new THREE.ConeGeometry(0.74, 1, 4));
      roofGeo.rotateY(Math.PI / 4);
      roofGeo.translate(0, 0.5, 0);
      const bodyMesh = new THREE.InstancedMesh(bodyGeo, track(new THREE.MeshStandardMaterial({ roughness: 0.9 })), spots.length);
      const roofMesh = new THREE.InstancedMesh(roofGeo, track(new THREE.MeshStandardMaterial({ roughness: 0.8 })), spots.length);
      const dummy = new THREE.Object3D();
      const col = new THREE.Color();
      spots.forEach((s, i) => {
        const y = heightAt(s.x, s.z) - 0.6;
        dummy.position.set(s.x, y, s.z);
        dummy.rotation.set(0, s.yaw, 0);
        dummy.scale.set(s.w, s.h + 0.6, s.d);
        dummy.updateMatrix();
        bodyMesh.setMatrixAt(i, dummy.matrix);
        bodyMesh.setColorAt(i, col.setHex(HOUSE_WALLS[i % HOUSE_WALLS.length]));
        const flatRoof = s.h > 8;
        dummy.position.set(s.x, y + s.h + 0.6, s.z);
        dummy.scale.set(s.w * 1.04, flatRoof ? 0.3 : Math.min(s.w, s.d) * 0.45, s.d * 1.04);
        dummy.updateMatrix();
        roofMesh.setMatrixAt(i, dummy.matrix);
        roofMesh.setColorAt(i, col.setHex(flatRoof ? FLAT_ROOFS[i % FLAT_ROOFS.length] : PITCHED_ROOFS[i % PITCHED_ROOFS.length]));
      });
      bodyMesh.receiveShadow = true;
      roofMesh.receiveShadow = true;
      group.add(bodyMesh, roofMesh);
    }
  }

  // ------------------------------------------------------------ Carte 2D
  const minimap = paintMiniMap(data, named);

  // ------------------------------------------------------------ Requêtes
  const surfaceOf = (road: SectorRoad): DriveSurface =>
    road.k === 'steps' || road.s === 'c' ? 'cobble' : road.s === 'l' ? 'laterite' : 'asphalt';

  const roadAt = (x: number, z: number): SectorRoad | null => {
    const hit = roadIndex.query(x, z, (r) => !PATH_KINDS.includes(r.k));
    if (hit) return hit.item;
    return roadIndex.query(x, z)?.item ?? null;
  };

  const drivable = (r: SectorRoad) => !NON_DRIVABLE.includes(r.k) && r.k !== 'pedestrian';
  /** Voie de droite (on roule à droite à Madagascar), cap dans le sens du tracé OSM */
  const placeOnHit = (hit: { x: number; z: number; dx: number; dz: number; item: SectorRoad }) => {
    const off = hit.item.o ? 0 : Math.min(hit.item.w / 4, 2.2);
    return { x: hit.x - hit.dz * off, z: hit.z + hit.dx * off, heading: Math.atan2(hit.dx, hit.dz) };
  };

  const snapToRoad = (x: number, z: number) => {
    const hit = roadIndex.nearest(x, z, drivable) ?? roadIndex.nearest(x, z);
    return hit ? placeOnHit(hit) : null;
  };

  const spawnSnap = (() => {
    const { x, z, road } = data.spawn;
    const onNamedRoad = road ? roadIndex.nearest(x, z, (r) => r.n === road && MAJOR.includes(r.k)) : null;
    if (onNamedRoad && onNamedRoad.dist < 250) return placeOnHit(onNamedRoad);
    const major = roadIndex.nearest(x, z, (r) => MAJOR.includes(r.k));
    if (major && major.dist < 120) return placeOnHit(major);
    return snapToRoad(x, z) ?? { x, z, heading: 0 };
  })();

  return {
    group,
    data,
    bounds,
    spawn: spawnSnap,
    minimap,
    heightAt,
    surfaceAt: (x, z) => {
      const r = roadAt(x, z);
      return r ? surfaceOf(r) : 'laterite';
    },
    roadAt,
    placeAt: (x, z) => {
      let best = '';
      let bestD = Infinity;
      for (const p of data.places) {
        const d = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d < bestD) {
          bestD = d;
          best = p.n;
        }
      }
      return best;
    },
    landmarkNear: (x, z, radius) => {
      let best: string | null = null;
      let bestD = radius * radius;
      for (const p of named) {
        const d = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d < bestD) {
          bestD = d;
          best = p.n;
        }
      }
      return best;
    },
    pushCircle: (x, z, r) => obstacles.pushCircle(x, z, r),
    snapToRoad,
    dispose: () => {
      group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          const m = mesh.material as THREE.Material | THREE.Material[];
          if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
          else m?.dispose();
        }
      });
      disposables.forEach((d) => d.dispose());
    }
  };
}

// ---------------------------------------------------------------------------
// Toits
// ---------------------------------------------------------------------------
function isRoughlyRectangular(ring: number[]): boolean {
  for (let k = 0; k < 4; k++) {
    const ax = ring[k * 2];
    const az = ring[k * 2 + 1];
    const bx = ring[((k + 1) % 4) * 2];
    const bz = ring[((k + 1) % 4) * 2 + 1];
    const cx = ring[((k + 2) % 4) * 2];
    const cz = ring[((k + 2) % 4) * 2 + 1];
    const e0x = bx - ax;
    const e0z = bz - az;
    const e1x = cx - bx;
    const e1z = cz - bz;
    const cos = Math.abs(e0x * e1x + e0z * e1z) / ((Math.hypot(e0x, e0z) * Math.hypot(e1x, e1z)) || 1);
    if (cos > 0.26) return false;
  }
  return true;
}

function addFlatRoof(acc: MeshAccumulator, ring: number[], y: number, color: THREE.Color, facing: THREE.Vector3): void {
  const contour: THREE.Vector2[] = [];
  for (let k = 0; k < ring.length; k += 2) contour.push(new THREE.Vector2(ring[k], ring[k + 1]));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const ny = facing.y >= 0 ? 1 : -1;
  const base = acc.vertexCount;
  for (const p of contour) acc.vertex(p.x, y, p.y, 0, ny, 0, p.x * 0.25, p.y * 0.25, color);
  for (const [a, b, c] of tris) {
    // Orientation : normale (b - a) × (c - a) doit pointer vers `facing`
    const ax = contour[a].x;
    const az = contour[a].y;
    const crossY = (contour[c].x - ax) * (contour[b].y - az) - (contour[b].x - ax) * (contour[c].y - az);
    if (crossY * ny > 0) acc.tri(base + a, base + b, base + c);
    else acc.tri(base + a, base + c, base + b);
  }
}

function addPitchedRoof(
  acc: MeshAccumulator,
  ring: number[],
  yTop: number,
  roofColor: THREE.Color,
  gableColor: THREE.Color,
  hip: boolean,
  pitch: number,
  tmp: {
    facing: THREE.Vector3;
    up: THREE.Vector3;
    cx: number;
    cz: number;
  }
): void {
  const c = [0, 1, 2, 3].map((k) => new THREE.Vector3(ring[k * 2], yTop, ring[k * 2 + 1]));
  // c0→c1 = long pan
  if (c[0].distanceTo(c[1]) < c[1].distanceTo(c[2])) c.push(c.shift()!);
  const [c0, c1, c2, c3] = c;
  const shortLen = (c1.distanceTo(c2) + c3.distanceTo(c0)) / 2;
  const longLen = (c0.distanceTo(c1) + c2.distanceTo(c3)) / 2;
  const rise = shortLen * pitch;
  const ra = new THREE.Vector3().addVectors(c3, c0).multiplyScalar(0.5);
  const rb = new THREE.Vector3().addVectors(c1, c2).multiplyScalar(0.5);
  ra.y = rb.y = yTop + rise;
  if (hip) {
    const axis = new THREE.Vector3().subVectors(rb, ra).setY(0).normalize();
    const inset = Math.min(shortLen * 0.5, longLen * 0.5 - 0.2);
    ra.addScaledVector(axis, Math.max(0, inset));
    rb.addScaledVector(axis, -Math.max(0, inset));
  }
  const { up } = tmp;
  // Pans
  acc.flatTri(c0, c1, rb, up, roofColor);
  acc.flatTri(c0, rb, ra, up, roofColor);
  acc.flatTri(c2, c3, ra, up, roofColor);
  acc.flatTri(c2, ra, rb, up, roofColor);
  // Pignons (murs) ou croupes (toit)
  const endColor = hip ? roofColor : gableColor;
  const out = tmp.facing;
  out.set((c1.x + c2.x) / 2 - tmp.cx, hip ? 2 : 0, (c1.z + c2.z) / 2 - tmp.cz);
  acc.flatTri(c1, c2, rb, out, endColor);
  out.set((c3.x + c0.x) / 2 - tmp.cx, hip ? 2 : 0, (c3.z + c0.z) / 2 - tmp.cz);
  acc.flatTri(c3, c0, ra, out, endColor);
}

// ---------------------------------------------------------------------------
// Carte 2D (mini-carte et grande carte)
// ---------------------------------------------------------------------------
function paintMiniMap(data: SectorData, named: { n: string; x: number; z: number }[]): MiniMapData {
  const pxPerM = 0.75;
  const { halfW, halfH } = data.extent;
  const W = Math.ceil(halfW * 2 * pxPerM);
  const H = Math.ceil(halfH * 2 * pxPerM);
  const base = document.createElement('canvas');
  base.width = W;
  base.height = H;
  const ctx = base.getContext('2d')!;
  const tx = (x: number) => (x + halfW) * pxPerM;
  const tz = (z: number) => (z + halfH) * pxPerM;

  ctx.fillStyle = '#efe7da';
  ctx.fillRect(0, 0, W, H);
  for (const g of data.green) {
    ctx.fillStyle = MAP_COLORS[g.k ?? 'grass'] ?? MAP_COLORS.grass;
    areaPath(ctx, g, tx, tz);
    ctx.fill('evenodd');
  }
  ctx.fillStyle = '#9ccbec';
  for (const w of data.water) {
    areaPath(ctx, w, tx, tz);
    ctx.fill('evenodd');
  }
  ctx.strokeStyle = '#9ccbec';
  ctx.lineCap = 'round';
  for (const ww of data.waterways) {
    ctx.lineWidth = Math.max(1, ww.w * pxPerM);
    ctx.beginPath();
    polylinePath(ctx, ww.p, tx, tz);
    ctx.stroke();
  }
  ctx.fillStyle = '#ddd0bf';
  ctx.strokeStyle = '#c9b8a3';
  ctx.lineWidth = 0.6;
  for (const b of data.buildings) {
    ctx.beginPath();
    polygonPath(ctx, b.p, tx, tz);
    ctx.fill();
    ctx.stroke();
  }
  // Rails
  ctx.strokeStyle = '#9b948b';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([4, 3]);
  for (const r of data.rails) {
    ctx.beginPath();
    polylinePath(ctx, r, tx, tz);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // Rues : contour puis remplissage, du plus petit au plus grand
  ctx.lineJoin = 'round';
  const sorted = [...data.roads].sort((a, b) => roadLayer(a.k) - roadLayer(b.k));
  for (const pass of ['casing', 'fill'] as const) {
    for (const r of sorted) {
      const layer = roadLayer(r.k);
      const w = Math.max(layer === 1 ? 0.9 : 1.8, r.w * pxPerM * (layer === 1 ? 0.7 : 1));
      if (r.tu) ctx.setLineDash([3, 3]);
      ctx.beginPath();
      polylinePath(ctx, r.p, tx, tz);
      if (pass === 'casing') {
        if (layer === 1) {
          ctx.setLineDash([]);
          continue;
        }
        ctx.strokeStyle = layer === 3 ? '#d39b3a' : '#bfb3a3';
        ctx.lineWidth = w + 1.6;
      } else {
        ctx.strokeStyle = layer === 3 ? '#f7d06b' : layer === 2 ? '#ffffff' : r.k === 'steps' ? '#c46a4a' : '#f6f1ea';
        ctx.lineWidth = w;
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  const labeled = document.createElement('canvas');
  labeled.width = W;
  labeled.height = H;
  const lctx = labeled.getContext('2d')!;
  lctx.drawImage(base, 0, 0);
  lctx.textAlign = 'center';
  lctx.textBaseline = 'middle';
  lctx.lineJoin = 'round';
  // Monuments nommés (petit point)
  lctx.font = '600 10px sans-serif';
  for (const p of named) {
    if (p.n.length > 34) continue;
    lctx.fillStyle = '#7a5a3a';
    lctx.beginPath();
    lctx.arc(tx(p.x), tz(p.z), 2, 0, Math.PI * 2);
    lctx.fill();
  }
  // Quartiers
  lctx.font = 'bold 15px sans-serif';
  for (const p of data.places) {
    lctx.strokeStyle = 'rgba(255,255,255,0.9)';
    lctx.lineWidth = 4;
    lctx.strokeText(p.n.toUpperCase(), tx(p.x), tz(p.z));
    lctx.fillStyle = '#5b4636';
    lctx.fillText(p.n.toUpperCase(), tx(p.x), tz(p.z));
  }
  // Grands noms de rues
  lctx.font = 'italic 600 11px sans-serif';
  const done = new Set<string>();
  for (const r of data.roads) {
    if (!r.n || done.has(r.n) || roadLayer(r.k) !== 3 || r.p.length < 4) continue;
    done.add(r.n);
    const mid = Math.floor(r.p.length / 4) * 2;
    const ax = r.p[mid - 2] ?? r.p[0];
    const az = r.p[mid - 1] ?? r.p[1];
    const bx = r.p[mid];
    const bz = r.p[mid + 1];
    let ang = Math.atan2(tz(bz) - tz(az), tx(bx) - tx(ax));
    if (ang > Math.PI / 2) ang -= Math.PI;
    if (ang < -Math.PI / 2) ang += Math.PI;
    lctx.save();
    lctx.translate(tx((ax + bx) / 2), tz((az + bz) / 2));
    lctx.rotate(ang);
    lctx.strokeStyle = 'rgba(255,255,255,0.9)';
    lctx.lineWidth = 3;
    lctx.strokeText(r.n, 0, 0);
    lctx.fillStyle = '#6b4b1f';
    lctx.fillText(r.n, 0, 0);
    lctx.restore();
  }

  return { base, labeled, pxPerM, minX: -halfW, minZ: -halfH };
}

export function isDrivableRoad(road: SectorRoad | null): boolean {
  return !!road && !NON_DRIVABLE.includes(road.k);
}

