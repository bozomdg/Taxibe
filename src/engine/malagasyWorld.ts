import * as THREE from 'three';
import { TaxibeLine } from '../data/madagascarData';
import {
  createPotholeDecal,
  createLateriteTexture,
  createLateriteNormalTexture,
  createRicePaddyTexture,
} from './proceduralTextures';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { lavakaBowl, RoadQuery } from './vehiclePhysics';
import { ArticulatedPersonRig, createArticulatedPerson, type PersonRole } from './malagasyCharacters';
import { hasOpenGutter, quartierAt, type Quartier, type TanaSectors } from './tanaGeo';
import {
  type Archetype,
  archetypeMaterial,
  AWNING_TINTS,
  BRICK_TINTS,
  commercialArchetype,
  instantiateArchetypes,
  type Placement,
  STUCCO_TINTS,
  tranoGasyArchetype
} from './malagasyArchitecture';
import {
  canvasMaterial,
  glowTexture,
  matAwning,
  matBrick,
  matGranite,
  matIron,
  matLamp,
  matPlain,
  matRoad,
  matShopSign,
  matStone,
  matStucco,
  matVertexColor,
  matWood,
  nightGlow,
  PartBuilder,
  sharedGeo,
  worldUV
} from './pbrMaterials';
import { CITY_GROUND_Y, makeTerrainSampler, roughenCrown } from './roadOverhaul';

/** Indices fournis par la trame de route réelle d'Antananarivo (tanaGeo) */
export interface TanaWorldHints {
  sectors: TanaSectors;
  stopZ: Record<string, number>;
}

let lampSlotsCache: Map<string, THREE.BufferGeometry> | null = null;
/** Lampadaire en fonte : socle, fût conique, bague, crosse courbe vers la chaussée (-X), lanterne. */
function streetlampSlots() {
  if (lampSlotsCache) return lampSlotsCache;
  const pb = new PartBuilder();
  pb.add('iron', new THREE.CylinderGeometry(0.2, 0.26, 0.7, 10), [0, 0.35, 0]);
  pb.add('iron', new THREE.CylinderGeometry(0.07, 0.12, 6.0, 10), [0, 3.6, 0]);
  pb.add('iron', new THREE.TorusGeometry(0.1, 0.035, 6, 10), [0, 1.2, 0], [Math.PI / 2, 0, 0]);
  const arm = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 6.4, 0),
    new THREE.Vector3(-0.25, 6.85, 0),
    new THREE.Vector3(-0.9, 7.0, 0),
    new THREE.Vector3(-1.45, 6.85, 0)
  ]);
  pb.add('iron', new THREE.TubeGeometry(arm, 10, 0.045, 6, false));
  pb.add('iron', new THREE.ConeGeometry(0.34, 0.3, 10, 1, true), [-1.45, 6.72, 0]);
  pb.add('lamp', new THREE.SphereGeometry(0.17, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), [-1.45, 6.62, 0]);
  lampSlotsCache = pb.build();
  return lampSlotsCache;
}

/**
 * Fusionne les meshes statiques d'un groupe par (matériau × tronçon z) en coordonnées monde :
 * des centaines d'objets → quelques draw calls, le frustum culling reste efficace par tronçon.
 */
function bakeStatic(root: THREE.Object3D, chunk: number): THREE.Group {
  root.updateMatrixWorld(true);
  const buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[]; shadow: boolean }>();
  const center = new THREE.Vector3();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material)) return;
    const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrixWorld);
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    g.computeBoundingBox();
    g.boundingBox!.getCenter(center);
    const key = `${m.material.uuid}:${Math.floor(center.z / chunk)}`;
    const b = buckets.get(key) ?? { mat: m.material, geos: [], shadow: m.castShadow };
    b.geos.push(g);
    buckets.set(key, b);
  });
  const out = new THREE.Group();
  buckets.forEach(({ mat, geos, shadow }) => {
    const merged = mergeGeometries(geos, false);
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    out.add(mesh);
  });
  return out;
}

function crossedBoundary(z: number, step: number, period: number): boolean {
  return Math.floor(z / period) !== Math.floor((z - step) / period);
}

export interface StopVisual {
  stopId: string;
  name: string;
  malagasyCall: string;
  zPos: number;
  isTerminus: boolean;
  waitingRigs: ArticulatedPersonRig[];
  waitingHomePos: THREE.Vector3[];
  alightingRigs: ArticulatedPersonRig[];
  zoneMesh: THREE.Mesh;
  boardedThisLap: boolean;
  alightedThisLap: boolean;
  gpsCoords: string;
}

/** Épicerie ou pompe où le chauffeur à pied interagit ; (frontX, frontZ) : là où il se tient. */
export interface ServicePoint {
  x: number;
  y: number;
  z: number;
  frontX: number;
  frontZ: number;
  /** orientation : le comptoir (-X local) regarde la chaussée */
  yaw: number;
}

/** Épicerie-gargote : comptoir face à la chaussée (-X local), toile rayée, enseigne, marchandises. */
let kioskParts: Map<string, THREE.BufferGeometry> | null = null;
const kioskSlots = (): Map<string, THREE.BufferGeometry> =>
  (kioskParts ??= (() => {
    const pb = new PartBuilder();
    const box = (slot: string, size: [number, number, number], pos: [number, number, number], color?: number, rot: [number, number, number] = [0, 0, 0]) =>
      pb.add(slot, new THREE.BoxGeometry(...size), pos, rot, [1, 1, 1], color === undefined ? {} : { color });
    box('wood', [0.9, 1.0, 2.4], [-0.2, 0.5, 0]);
    box('wood', [0.1, 2.3, 2.4], [0.6, 1.15, 0]);
    box('wood', [0.5, 0.05, 2.3], [0.32, 1.25, 0]);
    box('wood', [0.5, 0.05, 2.3], [0.32, 1.75, 0]);
    for (const [px, pz] of [[-0.62, -1.15], [-0.62, 1.15], [0.6, -1.15], [0.6, 1.15]]) {
      pb.add('wood', new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6), [px, 1.2, pz]);
    }
    pb.add('roof', new THREE.BoxGeometry(1.7, 0.05, 2.9), [-0.05, 2.45, 0], [0, 0, 0.12]);
    box('sign', [0.06, 0.42, 2.2], [-0.7, 2.12, 0]);
    // marchandises : bouteilles d'eau, bières, paquets, régimes de bananes, mofo gasy
    const goods: [number, number, number, number][] = [];
    for (let i = 0; i < 9; i++) goods.push([0.32, 1.37, -1.0 + i * 0.25, [0x9fd3e8, 0x5a3a1c, 0x2e7d32, 0xe8c33a][i % 4]]);
    for (let i = 0; i < 8; i++) goods.push([0.32, 1.87, -0.95 + i * 0.27, [0xd9452b, 0xf2f2ea, 0x2457a6, 0xe08a1e][i % 4]]);
    goods.forEach(([x, y, z, c], i) => {
      if (i < 9) pb.add('goods', new THREE.CylinderGeometry(0.045, 0.05, 0.24, 6), [x, y, z], [0, 0, 0], [1, 1, 1], { color: c });
      else pb.add('goods', new THREE.BoxGeometry(0.22, 0.2, 0.16), [x, y + 0.1, z], [0, 0, 0], [1, 1, 1], { color: c });
    });
    for (let i = 0; i < 6; i++) {
      pb.add('goods', new THREE.SphereGeometry(0.07, 7, 5), [-0.42, 1.04, -0.6 + i * 0.13], [0, 0, 0], [1, 0.55, 1], { color: 0xc98a3a });
    }
    pb.add('goods', new THREE.CylinderGeometry(0.03, 0.03, 0.34, 5), [-0.3, 1.18, 0.75], [0.5, 0, 0.3], [1, 1, 1], { color: 0xe7c83d });
    pb.add('goods', new THREE.CylinderGeometry(0.03, 0.03, 0.34, 5), [-0.3, 1.18, 0.85], [0.6, 0, -0.2], [1, 1, 1], { color: 0xe7c83d });
    return pb.build();
  })());

/** Pompe à gasoil des terminus : socle, colonne, afficheur, pistolet ; tout en couleurs de sommets. */
const pumpGeo = () =>
  sharedGeo('fuelPump', () => {
    const pb = new PartBuilder();
    const add = (g: THREE.BufferGeometry, pos: [number, number, number], color: number, rot: [number, number, number] = [0, 0, 0]) =>
      pb.add('p', g, pos, rot, [1, 1, 1], { color });
    add(new THREE.BoxGeometry(1.3, 0.16, 1.8), [0, 0.08, 0], 0x8d8a84);
    add(new THREE.BoxGeometry(0.55, 1.7, 0.85), [0, 1.0, 0], 0xc62f25);
    add(new THREE.BoxGeometry(0.6, 0.34, 0.9), [0, 2.02, 0], 0xf1ede2);
    add(new THREE.BoxGeometry(0.03, 0.3, 0.5), [-0.29, 1.45, 0], 0x1d2a22);
    add(new THREE.BoxGeometry(0.04, 0.08, 0.44), [-0.3, 1.47, 0], 0x7fe08a);
    add(new THREE.BoxGeometry(0.12, 0.22, 0.08), [-0.33, 1.05, 0.26], 0x1b1b1b);
    add(new THREE.TorusGeometry(0.32, 0.022, 5, 12, Math.PI * 1.2), [-0.32, 0.72, 0.26], 0x161616, [0, Math.PI / 2, 0]);
    add(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6), [0.45, 1.3, -0.7], 0xd8d4c8);
    return pb.build().get('p')!;
  });

/** Panneau « GASOIL » au-dessus de la pompe. */
const matPumpSign = () =>
  canvasMaterial('pumpSign', 256, 96, (c) => {
    c.fillStyle = '#c62f25';
    c.fillRect(0, 0, 256, 96);
    c.fillStyle = '#fff6e0';
    c.fillRect(8, 8, 240, 80);
    c.fillStyle = '#c62f25';
    c.font = 'bold 54px "Trebuchet MS", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('GASOIL', 128, 50);
  }, { roughness: 0.7 });

/** Garage de pièces à côté d'une station : murs et toit en tôle ondulée ('wall', 'roof'), pneus empilés, bidons,
 *  établi avec un moteur ('g', en couleurs de sommets). */
let garageParts: Map<string, THREE.BufferGeometry> | null = null;
const garageSlots = (): Map<string, THREE.BufferGeometry> =>
  (garageParts ??= (() => {
    const pb = new PartBuilder();
    const add = (g: THREE.BufferGeometry, pos: [number, number, number], color: number, rot: [number, number, number] = [0, 0, 0]) =>
      pb.add('g', g, pos, rot, [1, 1, 1], { color });
    // l'atelier est peu profond : le chauffeur à pied se tient à ~1 m devant les poteaux, pas dessous
    add(new THREE.BoxGeometry(2.0, 0.1, 3.4), [0.55, 0.05, 0], 0x8d8a84);
    pb.add('wall', new THREE.BoxGeometry(0.12, 2.4, 3.4), [1.5, 1.25, 0], [0, 0, 0], [1, 1, 1], { uvTile: 1.2 });
    for (const sz of [-1, 1]) pb.add('wall', new THREE.BoxGeometry(1.75, 2.4, 0.1), [0.62, 1.25, sz * 1.65], [0, 0, 0], [1, 1, 1], { uvTile: 1.2 });
    pb.add('roof', new THREE.BoxGeometry(2.2, 0.06, 3.9), [0.6, 2.55, 0], [0, 0, 0.1], [1, 1, 1], { uvTile: 1.2 });
    for (const sz of [-1, 1]) add(new THREE.CylinderGeometry(0.05, 0.05, 2.5, 6), [-0.25, 1.25, sz * 1.7], 0x3a3a3a);
    // pneus empilés, bidons, établi et un moteur d'occasion dessus
    for (const [pz, n] of [[0.9, 4], [1.3, 3], [-1.15, 3]] as const) {
      for (let k = 0; k < n; k++) add(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 10), [0.4, 0.21 + k * 0.22, pz], 0x1b1b1d);
    }
    add(new THREE.CylinderGeometry(0.27, 0.27, 0.8, 9), [1.1, 0.5, -1.2], 0x2f6db5);
    add(new THREE.CylinderGeometry(0.27, 0.27, 0.8, 9), [1.1, 0.5, -0.6], 0xc62f25);
    add(new THREE.BoxGeometry(0.7, 0.9, 1.5), [1.0, 0.55, 0.2], 0x7b5a3c);
    add(new THREE.BoxGeometry(0.5, 0.36, 0.8), [1.0, 1.2, 0.2], 0x74787a);
    add(new THREE.BoxGeometry(0.46, 0.08, 0.7), [1.0, 1.42, 0.2], 0xc2c6c9);
    return pb.build();
  })());

/** Panneau « GARAGE · PIÈCES » au-dessus de l'atelier. */
const matGarageSign = () =>
  canvasMaterial('garageSign', 512, 96, (c) => {
    c.fillStyle = '#1d4f91';
    c.fillRect(0, 0, 512, 96);
    c.fillStyle = '#fff6e0';
    c.fillRect(8, 8, 496, 80);
    c.fillStyle = '#1d4f91';
    c.font = 'bold 46px "Trebuchet MS", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('GARAGE · PIÈCES', 256, 50);
  }, { roughness: 0.7 });

export interface PotholeVisual {
  zPos: number;
  xPos: number;
  radius: number;
  lastHitTime: number;
}

/**
 * Emplacement d'un lavaka calculé AVANT la construction de la route : la
 * nappe d'asphalte est réellement enfoncée à cet endroit (vrai creux).
 */
export interface PotholeSpec {
  zPos: number;
  laneOffset: number;
  worldX: number;
  radius: number;
  depth: number;
}

/** Profil en bol (0 = hors du trou, 1 = fond). Partagé route + décals + PHYSIQUE (vehiclePhysics.lavakaBowl). */
function potholeBowl(ph: PotholeSpec, x: number, z: number): number {
  return lavakaBowl(ph.radius, ph.zPos, x - ph.worldX, z - ph.zPos);
}

/** Pétales de jacaranda ; fumées, poussière et sachets sont dans urbanPollution.ts. */
export interface ParticleSystem {
  update: (dt: number, busWorldPos: THREE.Vector3, hasJacarandas: boolean) => void;
}

/**
 * Pose sur chaque lavaka un décal qui épouse le creux (même profil que la
 * route), plus quelques zones d'asphalte arraché avec pavés apparents.
 */
function buildPotholeDecals(
  worldGroup: THREE.Group,
  road: RoadQuery,
  potholeSpecs: PotholeSpec[],
  cobbleAt: (z: number) => boolean,
  stopZs: number[],
  routeLength: number,
  sectors?: TanaSectors
) {
  const HOLE_VARIANTS = 4;
  const REVEAL_VARIANTS = 2;
  const MAX_LAT = 6.0; // le décal ne déborde pas sur le trottoir
  const N = 28;

  const mats = new Map<string, THREE.MeshStandardMaterial>();
  const getMat = (kind: 'hole' | 'reveal', variant: number, water: boolean) => {
    const key = `${kind}:${variant}:${water}`;
    let m = mats.get(key);
    if (!m) {
      const tex = createPotholeDecal(kind, variant, water);
      m = new THREE.MeshStandardMaterial({
        map: tex.map,
        normalMap: tex.normalMap,
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughness: water ? 0.4 : 0.92,
        metalness: 0.05,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      });
      mats.set(key, m);
    }
    return m;
  };

  const addDecal = (
    cx: number,
    cz: number,
    half: number,
    surfaceY: (x: number, z: number) => number,
    mat: THREE.Material
  ) => {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const u = i / N;
        const v = j / N;
        const z = cz + (v - 0.5) * 2 * half;
        let x = cx + (u - 0.5) * 2 * half;
        const rx = road.getRoadX(z);
        // Les sommets hors chaussée sont ramenés au bord : zone dégénérée = découpe
        x = Math.min(rx + MAX_LAT, Math.max(rx - MAX_LAT, x));
        pos.push(x, surfaceY(x, z), z);
        uv.push(u, v);
      }
    }
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * (N + 1) + i;
        const b = a + 1;
        const d = a + N + 1;
        const e = d + 1;
        idx.push(a, d, b, b, d, e); // normales vers le haut
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    worldGroup.add(mesh);
  };

  // Lavakas : le décal suit exactement le creux de la route (+ petit décalage)
  potholeSpecs.forEach((ph, i) => {
    const variant = i % HOLE_VARIANTS;
    addDecal(
      ph.worldX,
      ph.zPos,
      ph.radius * 2.2,
      (x, z) => {
        const b = potholeBowl(ph, x, z);
        return road.getRoadY(z) + 0.04 - ph.depth * b + 0.012 + 0.04 * b;
      },
      // aux 67 Ha les trous restent pleins d'eau (canalisations bouchées)
      getMat('hole', variant, variant % 2 === 0 || quartierAt(sectors, ph.zPos) === '67ha')
    );
  });

  // Asphalte arraché avec vieux pavés dessous (inutile sur la ligne déjà pavée)
  {
    let n = 0;
    for (let z = 150; z < routeLength - 100; z += 97) {
      if (cobbleAt(z)) continue;
      if (stopZs.some((sz) => Math.abs(sz - z) < 30)) continue;
      if (potholeSpecs.some((ph) => Math.abs(ph.zPos - z) < 8)) continue;
      const lat = ((z * 13) % 7) - 3.5;
      addDecal(
        road.getRoadX(z) + lat,
        z,
        1.9,
        (_x, zz) => road.getRoadY(zz) + 0.04 + 0.014,
        getMat('reveal', n++ % REVEAL_VARIANTS, false)
      );
    }
  }
}

/**
 * Generates seamless continuous road, crosswalks, avenue medians, streetlamps, curbs,
 * and sculpted terrain matching route biomes.
 */
function buildContinuousRoadAndTerrain(
  worldGroup: THREE.Group,
  line: TaxibeLine,
  road: RoadQuery,
  routeLength: number,
  isGolden: boolean,
  potholeSpecs: PotholeSpec[],
  tana?: TanaWorldHints
) {
  const zStart = -120;
  const zEnd = routeLength + 320;
  const stepZ = 6;
  const numSteps = Math.floor((zEnd - zStart) / stepZ);
  const roadHalfW = 6.2;
  const curbW = 1.05;

  const cobbleAt = (z: number) => line.id === 'ligne-194' || quartierAt(tana?.sectors, z) === '67ha';
  // bitume PBR (joints de goudron, fissures, poussière de latérite) + couleurs de sommets pour les creux de lavaka
  const roadMats = [false, true].map((cobble) => {
    const m = matRoad(line.roadHex, cobble).clone();
    m.vertexColors = true;
    return m;
  });

  // Grille fine de l'asphalte (25 verts en travers, 1 m en long) : assez
  // dense pour creuser de vrais bols de lavaka dans la chaussée, avec des
  // bords déchiquetés et un fond assombri par vertexColors.
  const roadPos: number[] = [];
  const roadUvs: number[] = [];
  const roadVertCols: number[] = [];
  const roadIdx: number[] = [];
  const roadStepZ = 1;
  const roadRows = Math.floor((zEnd - zStart) / roadStepZ);
  const roadColsCount = 25;

  for (let i = 0; i <= roadRows; i++) {
    const z = zStart + i * roadStepZ;
    const rx = road.getRoadX(z);
    const ry = road.getRoadY(z) + 0.04;
    const slopeX = road.getRoadSlopeX(z);
    const len = Math.hypot(slopeX, 1);
    const nx = 1 / len;
    const nz = -slopeX / len;
    const v = (z - zStart) / 12.4; // texture 1:1 (route large de 12,4 m)

    for (let c = 0; c < roadColsCount; c++) {
      const u = c / (roadColsCount - 1);
      const lat = (0.5 - u) * 2 * roadHalfW;
      const vx = rx + nx * lat;
      const vz = z + nz * lat;
      let vy = ry;
      let cr = 1;
      let cg = 1;
      let cb = 1;

      for (const ph of potholeSpecs) {
        if (Math.abs(vz - ph.zPos) > ph.radius * 1.9) continue;
        const bowl = potholeBowl(ph, vx, vz);
        if (bowl <= 0) continue;
        vy -= ph.depth * bowl;
        const shade = 1 - 0.62 * bowl;
        cr = Math.min(cr, shade);
        cg = Math.min(cg, shade * 0.86);
        cb = Math.min(cb, shade * 0.74);
      }

      roadPos.push(vx, vy, vz);
      roadUvs.push(u, v);
      roadVertCols.push(cr, cg, cb);
    }
  }

  for (let i = 0; i < roadRows; i++) {
    for (let c = 0; c < roadColsCount - 1; c++) {
      const a = i * roadColsCount + c;
      const b = a + 1;
      const d = (i + 1) * roadColsCount + c;
      const e = d + 1;
      roadIdx.push(a, b, d);
      roadIdx.push(b, e, d);
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
  roadGeo.setAttribute('color', new THREE.Float32BufferAttribute(roadVertCols, 3));
  roadGeo.setIndex(roadIdx);
  roadGeo.computeVertexNormals();
  const idxPerRow = (roadColsCount - 1) * 6;
  let runStart = 0;
  for (let i = 1; i <= roadRows; i++) {
    const cobble = cobbleAt(zStart + runStart * roadStepZ);
    if (i < roadRows && cobbleAt(zStart + i * roadStepZ) === cobble) continue;
    roadGeo.addGroup(runStart * idxPerRow, (i - runStart) * idxPerRow, cobble ? 1 : 0);
    runStart = i;
  }
  const roadMesh = new THREE.Mesh(roadGeo, roadMats);
  roadMesh.receiveShadow = true;
  worldGroup.add(roadMesh);

  // Ligne médiane à la française : tirets blanc cassé délavés de 3 m tous les 10 m, mats (pas d'émissif)
  const dashCount = Math.floor((zEnd - zStart) / 10);
  const dashMesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.14, 3),
    matPlain(0xe8e2d0, 0.92, 0, { transparent: true, opacity: 0.7, polygonOffset: true, polygonOffsetFactor: -2 }),
    dashCount
  );
  dashMesh.receiveShadow = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < dashCount; i++) {
    const z = zStart + i * 10 + 1.5;
    const rx = road.getRoadX(z);
    const ry = road.getRoadY(z) + 0.065;
    const yaw = Math.atan2(road.getRoadSlopeX(z), 1);
    const pitch = -Math.atan2((road.getRoadY(z + 1) - road.getRoadY(z - 1)) / 2, 1);
    dummy.position.set(rx, ry, z);
    dummy.rotation.order = 'YXZ';
    dummy.rotation.set(-Math.PI / 2 + pitch, yaw, 0);
    // Pas de pointillé qui flotte au-dessus d'un creux de lavaka.
    const overHole = potholeSpecs.some(
      (ph) => Math.hypot(rx - ph.worldX, z - ph.zPos) < ph.radius * 1.6
    );
    // ni marquage sur les pavés
    dummy.scale.setScalar(overHole || cobbleAt(z) ? 0.0001 : 1);
    dummy.updateMatrix();
    dashMesh.setMatrixAt(i, dummy.matrix);
  }
  dashMesh.instanceMatrix.needsUpdate = true;
  worldGroup.add(dashMesh);
  dummy.scale.set(1, 1, 1);

  // Zebra pedestrian crosswalks near bus stops
  const stopZs = tana ? Object.values(tana.stopZ) : line.stops.map((s) => s.distanceMeters);

  // Décals de lavakas (trous visibles) et asphalte arraché avec pavés
  buildPotholeDecals(worldGroup, road, potholeSpecs, cobbleAt, stopZs, routeLength, tana?.sectors);

  const zebraGeo = new THREE.PlaneGeometry(0.55, 2.2);
  const zebraCount = stopZs.length * 9;
  if (zebraCount > 0) {
    const zebraMesh = new THREE.InstancedMesh(
      zebraGeo,
      matPlain(0xe9e4d8, 0.9, 0, { transparent: true, opacity: 0.58, polygonOffset: true, polygonOffsetFactor: -2 }),
      zebraCount
    );
    zebraMesh.receiveShadow = true;
    let zIdx = 0;
    for (const sz of stopZs) {
      const cwZ = sz + 11.5;
      if (cwZ >= routeLength - 15) continue;
      const rx = road.getRoadX(cwZ);
      const ry = road.getRoadY(cwZ) + 0.068;
      const slopeX = road.getRoadSlopeX(cwZ);
      const yaw = Math.atan2(slopeX, 1);
      const pitch = -Math.atan2((road.getRoadY(cwZ + 1) - road.getRoadY(cwZ - 1)) / 2, 1);
      const len = Math.hypot(slopeX, 1);
      const nx = 1 / len;
      const nz = -slopeX / len;
      for (let s = -4; s <= 4; s++) {
        const lat = s * 1.15;
        dummy.position.set(rx + nx * lat, ry, cwZ + nz * lat);
        dummy.rotation.order = 'YXZ';
        dummy.rotation.set(-Math.PI / 2 + pitch, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        zebraMesh.setMatrixAt(zIdx++, dummy.matrix);
      }
    }
    zebraMesh.count = zIdx;
    zebraMesh.instanceMatrix.needsUpdate = true;
    worldGroup.add(zebraMesh);
  }

  // Avenue de l'Indépendance landscaped center median planters (Analakely ↔ Soarano)
  const avenueStart = tana?.sectors.avenueStart ?? 65;
  const avenueEnd = tana ? tana.sectors.avenueEnd : 580;
  if (line.id === 'ligne-119' && avenueEnd > avenueStart + 60) {
    const planters: number[] = [];
    for (let z = avenueStart + 25; z < avenueEnd - 25; z += 42) {
      const nearStop = stopZs.some((sz) => Math.abs(sz - z) < 22);
      if (!nearStop) planters.push(z);
    }
    if (planters.length > 0) {
      const curbBox = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.55, 0.24, 16),
        matStone(),
        planters.length
      );
      const shrubBox = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.36, 0.38, 15.2),
        new THREE.MeshStandardMaterial({ color: 0x2e8b57, roughness: 0.8 }),
        planters.length
      );
      planters.forEach((pz, i) => {
        const rx = road.getRoadX(pz);
        const ry = road.getRoadY(pz);
        const yaw = Math.atan2(road.getRoadSlopeX(pz), 1);
        const pitch = -Math.atan2((road.getRoadY(pz + 1) - road.getRoadY(pz - 1)) / 2, 1);
        dummy.rotation.order = 'YXZ';
        dummy.rotation.set(pitch, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(rx, ry + 0.14, pz);
        dummy.updateMatrix();
        curbBox.setMatrixAt(i, dummy.matrix);
        dummy.position.set(rx, ry + 0.34, pz);
        dummy.updateMatrix();
        shrubBox.setMatrixAt(i, dummy.matrix);
      });
      curbBox.instanceMatrix.needsUpdate = true;
      shrubBox.instanceMatrix.needsUpdate = true;
      worldGroup.add(curbBox, shrubBox);
    }
  }

  // Urban streetlamps ("lampadaires") along Antananarivo streets
  if (tana) {
    const lampSpots: { x: number; y: number; z: number; yaw: number; side: number }[] = [];
    for (let z = 45; z < routeLength - 40; z += 48) {
      if (
        line.id === 'ligne-119' &&
        z > tana.sectors.tunnelStart - 12 &&
        z < tana.sectors.tunnelEnd + 12
      ) {
        continue;
      }
      const side = Math.floor(z / 48) % 2 === 0 ? 1 : -1;
      lampSpots.push({
        x: road.getRoadX(z) + side * 7.35,
        y: road.getRoadY(z) + 0.08,
        z,
        yaw: Math.atan2(road.getRoadSlopeX(z), 1),
        side
      });
    }
    if (lampSpots.length > 0) {
      // Lampadaire en fonte : socle, fût conique, crosse courbe vers la chaussée, lanterne
      const iron = streetlampSlots().get('iron')!;
      const lamp = streetlampSlots().get('lamp')!;
      const poleMesh = new THREE.InstancedMesh(iron, matIron(), lampSpots.length);
      const lampHeadMesh = new THREE.InstancedMesh(lamp, matLamp(0xffcf8a, 3.2), lampSpots.length);
      // flaques de lumière chaude au sol, lampes allumées (applyTimeOfDay) — billboard additif, pas de PointLight
      const pool = new THREE.InstancedMesh(
        sharedGeo('lampPool', () => new THREE.PlaneGeometry(7, 7).rotateX(-Math.PI / 2)),
        nightGlow(
          new THREE.MeshBasicMaterial({
            map: glowTexture(),
            color: 0xffa94d,
            transparent: true,
            opacity: 0.5,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            visible: isGolden
          })
        ),
        lampSpots.length
      );
      lampSpots.forEach((lp, i) => {
        dummy.rotation.order = 'YXZ';
        // la crosse (-X local) pointe vers la chaussée
        dummy.rotation.set(0, lp.yaw + (lp.side > 0 ? 0 : Math.PI), 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(lp.x, lp.y, lp.z);
        dummy.updateMatrix();
        poleMesh.setMatrixAt(i, dummy.matrix);
        lampHeadMesh.setMatrixAt(i, dummy.matrix);
        dummy.rotation.set(0, 0, 0);
        dummy.position.set(lp.x - lp.side * 1.7, lp.y + 0.12, lp.z);
        dummy.updateMatrix();
        pool.setMatrixAt(i, dummy.matrix);
      });
      poleMesh.instanceMatrix.needsUpdate = true;
      lampHeadMesh.instanceMatrix.needsUpdate = true;
      poleMesh.castShadow = true;
      worldGroup.add(poleMesh, lampHeadMesh);
      // halos « corona » autour des lanternes, façon GTA : un seul Points additif pour toute la ligne
      const halo = new THREE.Points(
        new THREE.BufferGeometry().setAttribute(
          'position',
          new THREE.Float32BufferAttribute(lampSpots.flatMap((lp) => [lp.x - lp.side * 1.45, lp.y + 6.52, lp.z]), 3)
        ),
        nightGlow(
          new THREE.PointsMaterial({
            map: glowTexture(),
            color: 0xffc27a,
            size: 2.4,
            transparent: true,
            opacity: 0.85,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            visible: isGolden
          })
        )
      );
      halo.renderOrder = 2;
      worldGroup.add(halo);
      pool.instanceMatrix.needsUpdate = true;
      pool.renderOrder = 2;
      worldGroup.add(pool);
    }
  }

  // Bordures en granit taillé (alternance granit rose / pierre grise de Tana)
  const curbGeo = sharedGeo(`curb:${stepZ}`, () => {
    const g = new THREE.BoxGeometry(curbW, 0.34, stepZ + 0.15, 1, 1, 3).toNonIndexed();
    // léger chanfrein sur l'arête haute côté chaussée
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.1 && p.getX(i) < 0) p.setY(i, p.getY(i) - 0.04);
    g.computeVertexNormals();
    return worldUV(g, 1.2);
  });
  const curbRed = new THREE.InstancedMesh(curbGeo, matGranite(), numSteps);
  const curbWhite = new THREE.InstancedMesh(curbGeo, matStone(), numSteps);
  let lr = 0;
  let lw = 0;
  for (let i = 0; i < numSteps; i++) {
    const z = zStart + (i + 0.5) * stepZ;
    const rx = road.getRoadX(z);
    const ry = road.getRoadY(z) + 0.1;
    const slopeX = road.getRoadSlopeX(z);
    const yaw = Math.atan2(slopeX, 1);
    const pitch = -Math.atan2((road.getRoadY(z + 1) - road.getRoadY(z - 1)) / 2, 1);
    const len = Math.hypot(slopeX, 1);
    const nx = 1 / len;
    const nz = -slopeX / len;
    const target = i % 2 === 0 ? curbRed : curbWhite;
    const idx = i % 2 === 0 ? lr : lw;
    if (i % 2 === 0) lr += 2;
    else lw += 2;
    dummy.rotation.order = 'YXZ';
    dummy.rotation.set(pitch, yaw, 0);
    dummy.position.set(rx + nx * (roadHalfW + curbW * 0.45), ry, z + nz * (roadHalfW + curbW * 0.45));
    dummy.updateMatrix();
    target.setMatrixAt(idx, dummy.matrix);
    dummy.position.set(rx - nx * (roadHalfW + curbW * 0.45), ry, z - nz * (roadHalfW + curbW * 0.45));
    dummy.updateMatrix();
    target.setMatrixAt(idx + 1, dummy.matrix);
  }
  curbRed.count = lr;
  curbWhite.count = lw;
  curbRed.instanceMatrix.needsUpdate = true;
  curbWhite.instanceMatrix.needsUpdate = true;
  curbRed.receiveShadow = true;
  curbWhite.receiveShadow = true;
  worldGroup.add(curbRed);
  worldGroup.add(curbWhite);

  // Sculpted Terrain Ribbon with biome-aware elevation
  const lateriteTex = createLateriteTexture(line.groundHex);
  lateriteTex.repeat.set(14, numSteps * 0.25);
  const terrainMat = new THREE.MeshStandardMaterial({
    map: lateriteTex,
    normalMap: createLateriteNormalTexture(line.groundHex),
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.94,
    metalness: 0.02,
    vertexColors: true
  });

  const offsets = tana
    ? [-260, -180, -120, -70, -34, -14, -6.6, 6.6, 14, 34, 70, 120, 180, 260]
    : [-150, -98, -56, -28, -14, -6.6, 6.6, 14, 28, 56, 98, 150];
  const offSpan = Math.max(...offsets.map((o) => Math.abs(o)));
  const roadColIdx = offsets.findIndex((o) => Math.abs(o) < 8);
  const cols = offsets.length;
  const tPos: number[] = [];
  const tUvs: number[] = [];
  const tCols: number[] = [];
  const tIdx: number[] = [];

  // La couleur de sommet multiplie la texture latérite : facteur = teinte voulue / teinte du sol (linéaire, par canal)
  const groundLin = new THREE.Color(line.groundHex);
  const tintMul = (hex: number) => {
    const c = new THREE.Color(hex);
    return [c.r / groundLin.r, c.g / groundLin.g, c.b / groundLin.b];
  };
  const bareMul = tintMul(0x8c4c36); // latérite nue un peu moins saturée que groundHex (rouge criard sous le soleil golden)
  const grassMul = tintMul(0x6f8a3e);
  const dustMul = tintMul(0xa8714a);
  const tunnelRibbonStart = tana ? tana.sectors.tunnelStart : 660;
  const tunnelRibbonEnd = tana ? tana.sectors.tunnelEnd : 960;
  const lakeRibbonStart = tana ? tana.sectors.lakeStart : 1160;
  const lakeRibbonEnd = tana ? tana.sectors.lakeEnd : 1640;
  const lakeSide = tana ? tana.sectors.lakeSide : 1;
  const paddyStart = line.id === 'kofmad-rn7' ? 420 : (tana ? tana.sectors.campusFrom - 80 : 420);
  const paddyEnd = line.id === 'kofmad-rn7' ? 1300 : routeLength + 320;

  for (let i = 0; i <= numSteps; i++) {
    const z = zStart + i * stepZ;
    const rx = road.getRoadX(z);
    const ry = road.getRoadY(z);
    const slopeX = road.getRoadSlopeX(z);
    const len = Math.hypot(slopeX, 1);
    const nx = 1 / len;
    const nz = -slopeX / len;

    for (let c = 0; c < cols; c++) {
      const off = offsets[c];
      const absOff = Math.abs(off);
      let h = -0.12;

      if (absOff > 10) {
        const hillNoise =
          Math.sin(z * 0.015 + off * 0.045) * 6.5 +
          Math.cos(z * 0.031 - off * 0.06) * 3.8 +
          Math.sin(z * 0.007 + off * 0.02) * 8.0;

        if (line.id === 'ligne-119' && z > tunnelRibbonStart && z < tunnelRibbonEnd) {
          h = absOff > 12 ? 12 + (absOff - 12) * 0.35 + hillNoise * 0.3 : 0.2;
        } else if (
          line.hasLakeAnosy &&
          (lakeSide > 0 ? off > 12 : off < -12) &&
          z > lakeRibbonStart &&
          z < lakeRibbonEnd
        ) {
          h = absOff > 85 ? Math.max(0, hillNoise + 10) : -0.9;
        } else if (line.id === 'kofmad-rn7' && z > 180 && z < 360) {
          h = -4.2;
        } else if (absOff <= 14 && hasOpenGutter(tana?.sectors, z)) {
          h = -0.12;
        } else if (line.hasRicePaddies && off < -12 && z > paddyStart && z < paddyEnd) {
          h = -1.8 - Math.min(3.8, (absOff - 14) * 0.055);
        } else {
          const distFactor = Math.min(1, (absOff - 10) / 55);
          const ridgeLift = absOff > 45 ? (absOff - 45) * 0.24 : 0;
          h =
            (hillNoise * 0.72 + ridgeLift) * distFactor +
            (line.id === 'ligne-194' ? 5.2 * distFactor : 0);
          // en ville, jamais sous la plaine de base (même règle que makeTerrainSampler)
          if (tana) h = Math.max(h, CITY_GROUND_Y + 0.3 - ry);
        }
      }

      tPos.push(rx + nx * off, ry + h, z + nz * off);
      tUvs.push((off + offSpan) / (offSpan * 2), i / numSteps);
      // teinte d'ensemble : collines herbeuses, abords de route en latérite nue (casse la répétition de la texture)
      const grass =
        absOff < 18
          ? 0
          : THREE.MathUtils.clamp(Math.sin(z * 0.011 + off * 0.023) * 0.6 + Math.sin(z * 0.0047 - off * 0.017 + 1.3) * 0.5 + 0.2, 0, 1);
      const dust = (1 - grass) * THREE.MathUtils.clamp(Math.sin(z * 0.019 - off * 0.041 + 0.7) * 0.7 + 0.1, 0, 0.8);
      const shade = 0.88 + 0.12 * Math.sin(z * 0.031 + off * 0.05);
      for (let k = 0; k < 3; k++) tCols.push((bareMul[k] + (grassMul[k] - bareMul[k]) * grass + (dustMul[k] - bareMul[k]) * dust) * shade);
    }

    if (i < numSteps) {
      for (let c = 0; c < cols - 1; c++) {
        if (c === roadColIdx) continue;
        const a = i * cols + c;
        const b = a + 1;
        const d = (i + 1) * cols + c;
        const e = d + 1;
        tIdx.push(a, d, b);
        tIdx.push(b, d, e);
      }
    }
  }

  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  terrainGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tUvs, 2));
  terrainGeo.setAttribute('color', new THREE.Float32BufferAttribute(tCols, 3));
  terrainGeo.setIndex(tIdx);
  terrainGeo.computeVertexNormals();
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  // retrouvé par nom pour aplanir le relief sous une ruelle (sideStreet.ts)
  terrainMesh.name = 'terrain';
  terrainMesh.receiveShadow = true;
  worldGroup.add(terrainMesh);
}

/**
 * Ambohijatovo Tunnel Portal & Interior Chamber (legacy procedural fallback).
 */
function createAmbohijatovoTunnel(road: RoadQuery, zStart: number, zEnd: number): THREE.Group {
  const tunnel = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x3f3f46, roughness: 0.92 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  const steps = 10;
  const stepLen = (zEnd - zStart) / steps;

  for (let i = 0; i < steps; i++) {
    const z = zStart + (i + 0.5) * stepLen;
    const rx = road.getRoadX(z);
    const ry = road.getRoadY(z);
    const yaw = Math.atan2(road.getRoadSlopeX(z), 1);

    const arch = new THREE.Group();
    arch.position.set(rx, ry, z);
    arch.rotation.y = yaw;

    [-7.1, 7.1].forEach((wx) => {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(1.2, 6.2, stepLen + 0.5), stoneMat);
      wall.position.set(wx, 3.1, 0);
      arch.add(wall);
    });

    const roof = new THREE.Mesh(
      new THREE.CylinderGeometry(7.7, 7.7, stepLen + 0.5, 12, 1, false, 0, Math.PI),
      stoneMat
    );
    roof.rotation.z = Math.PI / 2;
    roof.rotation.y = Math.PI / 2;
    roof.position.y = 5.4;
    arch.add(roof);

    if (i % 2 === 0) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.16, 0.35), lampMat);
      lamp.position.set(0, 7.2, 0);
      arch.add(lamp);
    }
    tunnel.add(arch);
  }
  return tunnel;
}

/**
 * Ikopa River & Bridge Guardrails (RN7: z = 200m to 320m).
 */
function createIkopaRiverBridge(road: RoadQuery, zStart: number, zEnd: number): THREE.Group {
  const g = new THREE.Group();
  const zMid = (zStart + zEnd) * 0.5;
  const rx = road.getRoadX(zMid);
  const ry = road.getRoadY(zMid);

  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(260, zEnd - zStart + 40),
    new THREE.MeshStandardMaterial({ color: 0x3b6e8c, roughness: 0.2, metalness: 0.55 })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(rx, ry - 3.6, zMid);
  g.add(water);

  const railMat = new THREE.MeshStandardMaterial({
    color: 0xd4d4d8,
    metalness: 0.7,
    roughness: 0.4
  });
  for (let z = zStart; z <= zEnd; z += 8) {
    const bx = road.getRoadX(z);
    const by = road.getRoadY(z);
    const yaw = Math.atan2(road.getRoadSlopeX(z), 1);
    [-6.9, 6.9].forEach((side) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.15, 8.2), railMat);
      rail.position.set(bx + side, by + 0.6, z);
      rail.rotation.y = yaw;
      g.add(rail);
    });
  }
  return g;
}

/**
 * Mahamasina Barea Stadium Grandstand & Floodlight Towers.
 */
export function createMahamasinaStadium(): THREE.Group {
  const g = new THREE.Group();
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.85 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.7 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xfaf6f0, roughness: 0.6 });

  const stand = new THREE.Mesh(new THREE.BoxGeometry(16, 12, 85), concreteMat);
  stand.position.set(0, 6, 0);
  g.add(stand);

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(20, 1.2, 88), roofMat);
  canopy.position.set(-2, 14.5, 0);
  canopy.rotation.z = 0.14;
  g.add(canopy);

  const seats = new THREE.Mesh(new THREE.BoxGeometry(6, 7, 80), seatMat);
  seats.position.set(-6, 5.5, 0);
  seats.rotation.z = -0.35;
  g.add(seats);

  [-36, 36].forEach((fz) => {
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.7, 28, 8), concreteMat);
    mast.position.set(5, 14, fz);
    g.add(mast);
    const head = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 3.2, 4.5),
      matLamp(0xfff3d0, 2.4)
    );
    head.position.set(3.5, 28, fz);
    g.add(head);
  });
  return g;
}

/**
 * Rova de Manjakamiadana (Queen's Palace) perched on Analamanga ridge.
 */
export function createRovaPalace(): THREE.Group {
  const rova = new THREE.Group();
  const stoneMat = matStone();
  const roofMat = matPlain(0x3b2a26, 0.7, 0.1); // ardoise sombre du Rova

  const mainKeep = new THREE.Mesh(new THREE.BoxGeometry(22, 16, 16), stoneMat);
  mainKeep.position.y = 8;
  mainKeep.castShadow = true;
  rova.add(mainKeep);

  const mainRoof = new THREE.Mesh(new THREE.ConeGeometry(14.5, 7, 4), roofMat);
  mainRoof.position.y = 19.5;
  mainRoof.rotation.y = Math.PI / 4;
  rova.add(mainRoof);

  [
    [-11, -8],
    [11, -8],
    [-11, 8],
    [11, 8]
  ].forEach(([tx, tz]) => {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(4.2, 20, 4.2), stoneMat);
    tower.position.set(tx, 10, tz);
    rova.add(tower);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(3.4, 3.8, 4), roofMat);
    cap.position.set(tx, 21.8, tz);
    cap.rotation.y = Math.PI / 4;
    rova.add(cap);
  });
  return rova;
}

/** Fleurs de jacaranda : lavande bleutée peu saturée (le violet vif #8B5CF6 est celui des graphiques). */
export const JACARANDA_SHADES = [0x9a8bd3, 0x8e84cc, 0xa597da, 0x9388c9];

/**
 * Branching Jacaranda Tree with sculpted trunk limbs & lush purple blossom crown.
 */
export function createJacarandaTree(seed: number): THREE.Group {
  const tree = new THREE.Group();
  const trunkMat = matPlain(0x4a3525, 0.92);
  const blossomMat = matPlain(JACARANDA_SHADES[seed % JACARANDA_SHADES.length], 0.95);

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.42, 3.8, 8), trunkMat);
  trunk.position.y = 1.9;
  trunk.castShadow = true;
  tree.add(trunk);

  [
    [0.55, 0.4, 0.35],
    [-0.5, -0.35, 0.4],
    [0.15, 0.45, -0.5]
  ].forEach(([rx, rz, off]) => {
    const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.16, 2.4, 6), trunkMat);
    branch.position.set(off * 1.2, 3.9, off * 0.6);
    branch.rotation.set(rx, 0, rz);
    tree.add(branch);
  });

  const puffs: [number, number, number, number][] = [
    [0, 5.4, 0, 2.7],
    [1.45, 4.9, 0.85, 2.1],
    [-1.35, 5.0, -0.75, 2.15],
    [0.45, 6.2, -0.85, 1.9],
    [-0.6, 5.8, 1.1, 1.75]
  ];
  puffs.forEach(([px, py, pz, r]) => {
    const puff = new THREE.Mesh(roughenCrown(new THREE.IcosahedronGeometry(r, 1)), blossomMat);
    puff.position.set(px, py, pz);
    puff.scale.set(1.22, 0.72, 1.22);
    puff.castShadow = true;
    tree.add(puff);
  });

  const carpet = new THREE.Mesh(
    new THREE.CircleGeometry(2.8, 12),
    matPlain(0xa597da, 0.9, 0, { transparent: true, opacity: 0.45, depthWrite: false })
  );
  carpet.rotation.x = -Math.PI / 2;
  carpet.position.y = 0.08;
  tree.add(carpet);

  return tree;
}

export function createRavinalaTree(): THREE.Group {
  const group = new THREE.Group();
  const trunkMat = matPlain(0x5c4433, 0.9);
  const leafMat = matPlain(0x2e7a4a, 0.7, 0, { side: THREE.DoubleSide });

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 4.0, 7), trunkMat);
  trunk.position.y = 2.0;
  trunk.castShadow = true;
  group.add(trunk);

  for (let f = -5; f <= 5; f++) {
    const angle = (f / 5) * 1.18;
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.2, 0.06), leafMat);
    stalk.position.set(Math.sin(angle) * 1.5, 4.1 + Math.cos(angle) * 1.35, 0);
    stalk.rotation.z = -angle;
    group.add(stalk);

    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.55, 2.1, 0.04), leafMat);
    blade.position.set(Math.sin(angle) * 2.1, 4.4 + Math.cos(angle) * 1.9, 0);
    blade.rotation.z = -angle;
    group.add(blade);
  }
  return group;
}

export function createPineTree(seed: number): THREE.Group {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.26, 3.2, 6),
    matPlain(0x452b1f, 0.9)
  );
  trunk.position.y = 1.6;
  g.add(trunk);

  const foliageMat = new THREE.MeshStandardMaterial({
    color: seed % 2 === 0 ? 0x166534 : 0x14532d,
    roughness: 0.85
  });
  for (let tier = 0; tier < 3; tier++) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(2.1 - tier * 0.45, 2.8, 8), foliageMat);
    cone.position.y = 3.3 + tier * 1.55;
    cone.castShadow = true;
    g.add(cone);
  }
  return g;
}

/**
 * Builds the entire Madagascar scenery with distinct changing biomes along each route.
 */
export function buildMalagasyWorld(
  scene: THREE.Scene,
  line: TaxibeLine,
  road: RoadQuery,
  routeLength: number,
  isGolden: boolean,
  tana?: TanaWorldHints
): {
  stopVisuals: StopVisual[];
  potholes: PotholeVisual[];
  particles: ParticleSystem;
  clouds: THREE.Group;
  /** épiceries et stations GASOIL de la ligne (chauffeur à pied) */
  shops: ServicePoint[];
  pumps: ServicePoint[];
  /** garages de pièces (un à côté de chaque station) */
  garages: ServicePoint[];
  /** masque les tronçons de bâti lointains (à appeler avec la position z du joueur) */
  update: (playerZ: number) => void;
} {
  const worldGroup = new THREE.Group();
  scene.add(worldGroup);

  const stopZs = tana ? Object.values(tana.stopZ) : line.stops.map((s) => s.distanceMeters);

  // Lavakas : positions tirées AVANT la route pour pouvoir enfoncer réellement
  // la nappe d'asphalte (vrais creux) au lieu de poser des disques plats.
  const potholeSpecs: PotholeSpec[] = [];
  const potholeStep = Math.floor(82 / Math.max(0.35, line.potholeDensity));
  // État de la chaussée par quartier (m entre deux lavaka) : 67 Ha et Ambanidia très dégradés,
  // Ankatso presque intact. Les autres lignes gardent leur densité.
  const stepByQuartier: Record<Quartier, number> = {
    '67ha': 52, ampefiloha: 190, anosy: 210, ambohijatovo: 150, colline: 130, ambanidia: 55, ankatso: 320
  };
  const stepAt = (z: number) => {
    const q = quartierAt(tana?.sectors, z);
    return q ? stepByQuartier[q] : potholeStep;
  };
  for (let z = 110; z < routeLength - 80; z += stepAt(z)) {
    if (stopZs.some((sz) => Math.abs(sz - z) < 28)) continue;
    const laneOffset = ((z * 17) % 7.8) - 3.9;
    potholeSpecs.push({
      zPos: z,
      laneOffset,
      worldX: road.getRoadX(z) + laneOffset,
      radius: 1.3,
      depth: 0.14 + Math.abs(Math.sin(z * 0.37)) * 0.1
    });
  }

  buildContinuousRoadAndTerrain(
    worldGroup,
    line,
    road,
    routeLength,
    isGolden,
    potholeSpecs,
    tana
  );

  const tunnelStart = tana ? tana.sectors.tunnelStart : 760;
  const tunnelEnd = tana ? tana.sectors.tunnelEnd : 825;
  const avenueEnd = tana ? tana.sectors.avenueEnd : 580;
  const lakeStart = tana ? tana.sectors.lakeStart : 1160;
  const lakeEnd = tana ? tana.sectors.lakeEnd : 1640;
  const blocksFrom = tana ? tana.sectors.blocksFrom : 1650;
  const climbStart = tana ? tana.sectors.climbStart : 450;
  const housesUntil = tana ? tana.sectors.housesUntil : 1650;
  const campusFrom = tana ? tana.sectors.campusFrom : 1650;


  const whiteWoodMat = matStucco('#f2ece0');
  const ricePaddyMat = new THREE.MeshStandardMaterial({
    map: createRicePaddyTexture(),
    roughness: 0.55,
    metalness: 0.1
  });

  // Bâti des routes sans trame GPS : archétypes instanciés (trano gasy / commerces), façade vers la route
  const legacyHouses = new Map<Archetype, Placement[]>();
  const terrainPoint = makeTerrainSampler(line, road, tana?.sectors);
  const addBuilding = (arch: Archetype, side: number, z: number, seed: number, extra = 0) => {
    const off = side * (12.6 + arch.halfDepth + extra);
    const p = terrainPoint(z, off);
    const list = legacyHouses.get(arch) ?? [];
    legacyHouses.set(arch, list);
    list.push({
      x: p.x,
      y: Math.min(p.y, road.getRoadY(z) + 1.6) - 0.25,
      z: p.z,
      yaw: Math.atan2(road.getRoadSlopeX(z), 1) + (side > 0 ? -Math.PI / 2 : Math.PI / 2),
      tints: {
        stucco: STUCCO_TINTS[seed % STUCCO_TINTS.length],
        brick: BRICK_TINTS[seed % BRICK_TINTS.length],
        awning: AWNING_TINTS[seed % AWNING_TINTS.length]
      }
    });
  };
  // décor statique des routes sans trame GPS : fusionné par matériau et tronçon après construction
  const legacyStatic = new THREE.Group();
  const kilnGeo = sharedGeo('kiln', () => worldUV(new THREE.BoxGeometry(7.5, 4.2, 8.5).toNonIndexed(), 1.6));

  // --- DISTINCT BIOME SECTORS PER ROUTE (legacy fallback when !tana) ---
  if (!tana) {
    for (let z = 18; z < routeLength; z += 24) {
      const rX = road.getRoadX(z);
      const rY = road.getRoadY(z);
      const seed = Math.floor(z * 1.43);

      if (line.id === 'ligne-119') {
        if (z < avenueEnd) {
          if (crossedBoundary(z, 24, 76)) [-1, 1].forEach((side, sIdx) => addBuilding(commercialArchetype(seed + sIdx), side, z, seed + sIdx));
        } else if (z < lakeStart - 100) {
          if (z < tunnelStart - 20 || z > tunnelEnd + 20) {
            [-1, 1].forEach((side, sIdx) => {
              if ((seed + sIdx) % 2 === 0) addBuilding(tranoGasyArchetype(seed + sIdx), side, z, seed + sIdx);
            });
          }
        } else if (z >= blocksFrom) {
          if (crossedBoundary(z, 24, 56)) [-1, 1].forEach((side, sIdx) => addBuilding(commercialArchetype(seed + sIdx + 1), side, z, seed + sIdx));
        }
      } else if (line.id === 'ligne-194') {
        if (z >= climbStart && z < housesUntil) {
          [-1, 1].forEach((side, sIdx) => {
            if ((seed + sIdx) % 2 === 0) addBuilding(tranoGasyArchetype(seed + sIdx * 7), side, z, seed + sIdx, seed % 5);
          });
        } else if (z >= campusFrom) {
          if (crossedBoundary(z, 24, 72)) addBuilding(commercialArchetype(seed + 2), -1, z, seed, 2);
        }
      } else {
        // RN7 BIOMES
        if (z < 460 && (z < 180 || z > 340)) {
          if (crossedBoundary(z, 24, 48)) {
            // four à briques artisanal en briques crues
            const kiln = new THREE.Mesh(kilnGeo, matBrick());
            kiln.position.set(rX + 16, rY + 2.1, z);
            kiln.castShadow = true;
            kiln.receiveShadow = true;
            worldGroup.add(kiln);
          }
        } else if (z >= 480 && z < 1280) {
          if (crossedBoundary(z, 24, 48)) {
            for (let step = 0; step < 4; step++) {
              const paddy = new THREE.Mesh(
                new THREE.BoxGeometry(24 - step * 3.5, 0.75, 38),
                ricePaddyMat
              );
              paddy.position.set(rX - 24 - step * 11, rY - 1.5 - step * 0.75, z);
              paddy.receiveShadow = true;
              legacyStatic.add(paddy);
            }
          }
          if (crossedBoundary(z, 24, 96)) addBuilding(tranoGasyArchetype(seed), 1, z, seed);
        } else if (z >= 1850) {
          if (crossedBoundary(z, 24, 48)) [-1, 1].forEach((side, sIdx) => addBuilding(tranoGasyArchetype(seed + sIdx), side, z, seed + sIdx));
        }
      }

      // Roadside Trees per biome (non-tana routes)
      [-1, 1].forEach((side, sIdx) => {
        const nearStop = stopZs.some((sz) => Math.abs(sz - (z + 8)) < 17);
        if (nearStop) return;
        if (line.id === 'ligne-119' && z > tunnelStart - 20 && z < tunnelEnd + 20) return;
        if (line.id === 'kofmad-rn7' && z > 190 && z < 330) return;

        let tree: THREE.Group;
        if (line.id === 'kofmad-rn7' && z >= 1220 && z < 1850) {
          tree = createPineTree(seed + sIdx);
        } else if (
          line.hasJacarandas &&
          (line.id === 'ligne-119'
            ? z > lakeStart - 80 && z < lakeEnd + 80
            : (seed + sIdx) % 2 === 0)
        ) {
          tree = createJacarandaTree(seed + sIdx);
        } else {
          tree = createRavinalaTree();
        }

        const tj = Math.abs(Math.sin(seed * 12.9898 + sIdx * 78.233));
        if (tj < 0.22) return;
        tree.position.set(rX + side * (8.4 + tj * 1.0), rY, z + 8 + (tj - 0.5) * 9);
        tree.scale.setScalar(0.8 + tj * 0.55);
        legacyStatic.add(tree);
      });

      // RN7 Kilometer Posts
      if (line.id === 'kofmad-rn7' && crossedBoundary(z, 24, 96)) {
        const kmPost = new THREE.Group();
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.75, 0.25), whiteWoodMat);
        base.position.y = 0.37;
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(0.48, 0.24, 0.27),
          new THREE.MeshStandardMaterial({ color: 0xdc2626 })
        );
        cap.position.y = 0.82;
        kmPost.add(base, cap);
        kmPost.position.set(rX - 7.6, rY, z);
        legacyStatic.add(kmPost);
      }
    }
  }

  worldGroup.add(bakeStatic(legacyStatic, 240));

  const houseChunks = instantiateArchetypes(
    worldGroup,
    [...legacyHouses].map(([arch, placements]) => ({ arch, placements }))
  );

  // --- ICONIC ROUTE LANDMARKS (legacy fallback when !tana) ---
  if (line.id === 'ligne-119' && !tana) {
    worldGroup.add(createAmbohijatovoTunnel(road, tunnelStart, tunnelEnd));
    const rovaZ = 1280;
    const rova = createRovaPalace();
    rova.position.set(road.getRoadX(rovaZ) + 92, road.getRoadY(rovaZ) + 28, rovaZ);
    rova.rotation.y = -Math.PI / 3;
    worldGroup.add(rova);
  }

  if (line.id === 'ligne-194' && !tana) {
    const stad = createMahamasinaStadium();
    stad.position.set(road.getRoadX(240) + 26, road.getRoadY(240), 240);
    worldGroup.add(stad);

    const rova = createRovaPalace();
    rova.position.set(road.getRoadX(920) + 52, road.getRoadY(920) + 22, 920);
    worldGroup.add(rova);
  }

  if (line.id === 'kofmad-rn7') {
    worldGroup.add(createIkopaRiverBridge(road, 200, 320));
  }

  if (line.hasLakeAnosy && !tana) {
    const lakeZ = 1390;
    const lakeX = road.getRoadX(lakeZ) + 42;
    const lakeY = road.getRoadY(lakeZ) - 0.36;

    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x1e40af,
      roughness: 0.14,
      metalness: 0.72
    });
    const lakeMesh = new THREE.Mesh(new THREE.CylinderGeometry(34, 34, 0.3, 32), waterMat);
    lakeMesh.scale.set(1.0, 1.0, 1.75);
    lakeMesh.position.set(lakeX, lakeY, lakeZ);
    worldGroup.add(lakeMesh);

    const quay = new THREE.Mesh(
      new THREE.TorusGeometry(34.5, 0.9, 8, 36),
      new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.9 })
    );
    quay.rotation.x = Math.PI / 2;
    quay.scale.set(1.0, 1.75, 1.0);
    quay.position.set(lakeX, lakeY + 0.15, lakeZ);
    worldGroup.add(quay);

    const island = new THREE.Mesh(
      new THREE.CylinderGeometry(6.8, 7.8, 1.1, 16),
      new THREE.MeshStandardMaterial({ color: 0x2e8b57, roughness: 0.85 })
    );
    island.position.set(lakeX, lakeY + 0.4, lakeZ);
    worldGroup.add(island);

    const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.35, 15, 8), whiteWoodMat);
    obelisk.position.set(lakeX, lakeY + 8, lakeZ);
    obelisk.castShadow = true;
    worldGroup.add(obelisk);

    const angel = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.5, 0),
      new THREE.MeshStandardMaterial({ color: 0xf4a236, metalness: 0.85, roughness: 0.2 })
    );
    angel.position.set(lakeX, lakeY + 16.4, lakeZ);
    worldGroup.add(angel);
  }

  // Les nuages sont dessinés dans le ciel (createSkyDome) ; groupe vide gardé pour l'API.
  const clouds = new THREE.Group();

  // --- BUS STOPS WITH ARTICULATED WAITING & ALIGHTING PASSENGERS ---
  const stopVisuals: StopVisual[] = [];
  line.stops.forEach((stop, sIdx) => {
    const sZ = tana?.stopZ[stop.id] ?? stop.distanceMeters;
    const sX = road.getRoadX(sZ);
    const sY = road.getRoadY(sZ);
    const yaw = Math.atan2(road.getRoadSlopeX(sZ), 1);

    // Outbound (Aller -X) stop bay
    const zoneGeo = new THREE.PlaneGeometry(4.2, 18);
    const zoneMat = new THREE.MeshBasicMaterial({
      color: 0x2e8b57,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide
    });
    const zoneMesh = new THREE.Mesh(zoneGeo, zoneMat);
    zoneMesh.rotation.order = 'YXZ';
    zoneMesh.rotation.y = yaw;
    zoneMesh.rotation.x = -Math.PI / 2;
    zoneMesh.position.set(sX - 3.6, sY + 0.08, sZ);
    worldGroup.add(zoneMesh);

    // Return (Retour +X) stop bay marker & sign
    const returnZone = new THREE.Mesh(zoneGeo, zoneMat);
    returnZone.rotation.order = 'YXZ';
    returnZone.rotation.y = yaw;
    returnZone.rotation.x = -Math.PI / 2;
    returnZone.position.set(sX + 3.6, sY + 0.08, sZ);
    worldGroup.add(returnZone);

    const returnPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 3.3, 8), matIron());
    returnPole.position.set(sX + 7.6, sY + 1.65, sZ - 5.2);
    const returnSign = new THREE.Mesh(
      new THREE.BoxGeometry(1.3, 0.85, 0.14),
      new THREE.MeshStandardMaterial({ color: line.bannerHex })
    );
    returnSign.position.set(sX + 7.6, sY + 3.25, sZ - 5.2);
    returnSign.rotation.y = yaw;
    worldGroup.add(returnPole, returnSign);

    const shelter = new THREE.Group();
    shelter.position.set(sX - 7.8, sY, sZ);
    shelter.rotation.y = yaw;

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 3.3, 8), matIron());
    pole.position.set(0.4, 1.65, 5.2);
    shelter.add(pole);

    const signBoard = new THREE.Mesh(
      new THREE.BoxGeometry(1.3, 0.85, 0.14),
      new THREE.MeshStandardMaterial({ color: line.bannerHex })
    );
    signBoard.position.set(0.4, 3.25, 5.2);
    shelter.add(signBoard);

    const shelterRoof = new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 0.12, 4.4),
      new THREE.MeshStandardMaterial({ color: line.bannerHex, roughness: 0.6 })
    );
    shelterRoof.position.set(-0.6, 2.55, 0);
    shelter.add(shelterRoof);

    [-1.8, 1.8].forEach((pz) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.5, 8), matIron());
      post.position.set(-1.3, 1.25, pz);
      shelter.add(post);
    });
    worldGroup.add(shelter);

    // Waiting passengers
    const waitingRigs: ArticulatedPersonRig[] = [];
    const waitingHomePos: THREE.Vector3[] = [];
    // profils selon le quartier : étudiants vers Ankatso, marchandes à Analakely / Petite Vitesse
    const label = `${stop.id} ${stop.name}`;
    const campus = /ankatso|univ|campus|ambohitsaina/i.test(label);
    const market = /analakely|vitesse|march|isotry|anosibe|pochard|tsena/i.test(label);
    const pickRole = (i: number): PersonRole => {
      const r = (i * 37 + sIdx * 13) % 10;
      if (campus) return r < 7 ? 'student' : 'commuter';
      if (market) return r < 5 ? 'market' : r < 7 ? 'elder' : 'commuter';
      return r < 2 ? 'office' : r < 3 ? 'elder' : r < 4 ? 'student' : r < 5 ? 'market' : 'commuter';
    };
    for (let pIdx = 0; pIdx < stop.waitingCount; pIdx++) {
      const rig = createArticulatedPerson({ seed: pIdx + sIdx * 11, role: pickRole(pIdx) });
      const home = new THREE.Vector3(
        sX - 7.1 - (pIdx % 2) * 0.68,
        sY + 0.14,
        sZ - 3.4 + pIdx * 1.1
      );
      rig.group.position.copy(home);
      rig.group.rotation.y = Math.PI / 2;
      worldGroup.add(rig.group);
      waitingRigs.push(rig);
      waitingHomePos.push(home);
    }

    // Alighting passenger rigs
    const alightingRigs: ArticulatedPersonRig[] = [];
    for (let aIdx = 0; aIdx < 6; aIdx++) {
      const rig = createArticulatedPerson({ seed: aIdx + 20 + sIdx * 7, role: pickRole(aIdx + 5) });
      rig.group.visible = false;
      rig.group.rotation.y = -Math.PI / 2;
      worldGroup.add(rig.group);
      alightingRigs.push(rig);
    }

    stopVisuals.push({
      stopId: stop.id,
      name: stop.name,
      malagasyCall: stop.malagasyCall,
      zPos: sZ,
      isTerminus: sIdx === line.stops.length - 1,
      waitingRigs,
      waitingHomePos,
      alightingRigs,
      zoneMesh,
      boardedThisLap: false,
      alightedThisLap: false,
      gpsCoords: stop.gpsCoords
    });
  });

  // Épiceries-gargotes à chaque arrêt (côté +x, en face de l'abribus) et pompes à gasoil aux
  // terminus : on y va à pied (src/engine/survival.ts). Façade au bord de la rue marchable (7 m).
  const shops: ServicePoint[] = [];
  const pumps: ServicePoint[] = [];
  const servicePoint = (z: number, lateral: number): ServicePoint => {
    const zz = Math.min(routeLength - 6, Math.max(6, z));
    const rx = road.getRoadX(zz);
    const yaw = Math.atan2(road.getRoadSlopeX(zz), 1) + (lateral < 0 ? Math.PI : 0);
    return { x: rx + lateral, y: road.getRoadY(zz), z: zz, frontX: rx + Math.sign(lateral) * 6.75, frontZ: zz, yaw };
  };
  line.stops.forEach((stop, sIdx) => {
    const sZ = tana?.stopZ[stop.id] ?? stop.distanceMeters;
    shops.push(servicePoint(sZ + 4, 7.95));
    // pompes sur le trottoir de droite à l'aller (-x) : on y va sans traverser.
    // Celle du départ est à côté du point de départ du taxi-be (z 40), celle du terminus avant l'arrêt.
    if (sIdx === 0) pumps.push(servicePoint(sZ + 36, -7.55));
    else if (sIdx === line.stops.length - 1) pumps.push(servicePoint(sZ - 11, -7.55));
  });
  // Stations GASOIL et épiceries de quartier éparpillées dans la ville : un commerce tous les
  // ~650 m, côtés alternés, une station sur trois ; jamais sur un arrêt, dans le tunnel ou sous un lampadaire.
  const tunnelZone =
    tana && tana.sectors.tunnelEnd > tana.sectors.tunnelStart
      ? [tana.sectors.tunnelStart - 15, tana.sectors.tunnelEnd + 15]
      : null;
  const freeZ = (z: number): number | null => {
    for (let k = 0; k < 8; k++, z += 7) {
      const lampGap = (((z - 45) % 48) + 48) % 48; // lampadaires tous les 48 m depuis z = 45
      if (
        z > 70 &&
        z < routeLength - 70 &&
        !stopZs.some((sz) => Math.abs(sz - z) < 25) &&
        !(tunnelZone && z > tunnelZone[0] && z < tunnelZone[1]) &&
        lampGap > 3 &&
        lampGap < 45 &&
        ![...shops, ...pumps].some((sp) => Math.abs(sp.z - z) < 30)
      ) {
        return z;
      }
    }
    return null;
  };
  for (let i = 1; i * 650 < routeLength - 70; i++) {
    const z = freeZ(i * 650 + ((i * 137) % 160) - 80);
    if (z === null) continue;
    const side = i % 2 === 0 ? 1 : -1;
    if (i % 3 === 1) pumps.push(servicePoint(z, side * 7.55));
    else shops.push(servicePoint(z, side * 7.95));
  }
  // un garage de pièces à côté de chaque station, du même côté de la rue, à ±14 m (hors lampadaire)
  const garages: ServicePoint[] = [];
  pumps.forEach((p) => {
    const gz = [14, -14, 20, -20]
      .map((d) => p.z + d)
      .find((z) => {
        const lamp = (((z - 45) % 48) + 48) % 48;
        return z > 6 && z < routeLength - 6 && lamp > 3 && lamp < 45;
      });
    if (gz !== undefined) garages.push(servicePoint(gz, Math.sign(p.x - p.frontX) * 7.95));
  });
  const spDummy = new THREE.Object3D();
  const placeAll = (mesh: THREE.InstancedMesh, list: ServicePoint[]) => {
    list.forEach((sp, i) => {
      spDummy.rotation.set(0, sp.yaw, 0);
      spDummy.position.set(sp.x, sp.y, sp.z);
      spDummy.updateMatrix();
      mesh.setMatrixAt(i, spDummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    worldGroup.add(mesh);
  };
  if (shops.length > 0) {
    const parts = kioskSlots();
    placeAll(new THREE.InstancedMesh(parts.get('wood')!, matWood(), shops.length), shops);
    const roof = new THREE.InstancedMesh(parts.get('roof')!, matAwning(), shops.length);
    shops.forEach((_, i) => roof.setColorAt(i, new THREE.Color(i % 2 ? 0xc8402a : 0x2f7d4f)));
    placeAll(roof, shops);
    placeAll(new THREE.InstancedMesh(parts.get('sign')!, matShopSign(1), shops.length), shops);
    placeAll(new THREE.InstancedMesh(parts.get('goods')!, matVertexColor(0.6), shops.length), shops);
  }
  if (pumps.length > 0) {
    placeAll(new THREE.InstancedMesh(pumpGeo(), matVertexColor(0.5), pumps.length), pumps);
    const sign = new THREE.InstancedMesh(
      sharedGeo('pumpSignBoard', () => new THREE.BoxGeometry(0.08, 0.5, 1.3).translate(0.45, 2.85, -0.7)),
      matPumpSign(),
      pumps.length
    );
    placeAll(sign, pumps);
  }
  if (garages.length > 0) {
    const parts = garageSlots();
    placeAll(new THREE.InstancedMesh(parts.get('g')!, matVertexColor(0.6), garages.length), garages);
    // tôle ondulée des façades (assombrie au pied) : murs peints passés, toit rouillé
    const walls = new THREE.InstancedMesh(parts.get('wall')!, archetypeMaterial('tole'), garages.length);
    const roofs = new THREE.InstancedMesh(parts.get('roof')!, archetypeMaterial('tole'), garages.length);
    garages.forEach((_, i) => {
      walls.setColorAt(i, new THREE.Color([0x8fa8b8, 0x9cb59a, 0xc9b48a][i % 3]));
      roofs.setColorAt(i, new THREE.Color(0xb0643c));
    });
    placeAll(walls, garages);
    placeAll(roofs, garages);
    placeAll(
      new THREE.InstancedMesh(
        sharedGeo('garageSignBoard', () => new THREE.BoxGeometry(0.08, 0.5, 2.4).translate(-0.62, 2.95, 0)),
        matGarageSign(),
        garages.length
      ),
      garages
    );
  }

  // Lavaka (Potholes) — les creux sont creusés directement dans la géométrie
  // d'asphalte (buildContinuousRoadAndTerrain) et recouverts de décals ; on ne
  // garde ici que les colliders utilisés par la physique.
  const potholes: PotholeVisual[] = potholeSpecs.map((ph) => ({
    zPos: ph.zPos,
    xPos: ph.laneOffset,
    radius: ph.radius,
    lastHitTime: 0
  }));

  // Pétales de jacaranda : petits et éclairés (non lumineux), sinon ils passent pour des pastilles
  const pGeo = new THREE.DodecahedronGeometry(0.18, 0);
  const petalMat = new THREE.MeshLambertMaterial({ color: 0x8b72c9 });
  const pool = Array.from({ length: 25 }, () => {
    const mesh = new THREE.Mesh(pGeo, petalMat);
    mesh.visible = false;
    mesh.scale.set(0.24, 0.06, 0.24);
    scene.add(mesh);
    return { mesh, vel: new THREE.Vector3(), life: 0 };
  });

  const particles: ParticleSystem = {
    update(dt, busWorldPos, hasJacarandas) {
      for (const p of pool) {
        if (p.life > 0) {
          p.life -= dt;
          p.mesh.position.addScaledVector(p.vel, dt);
          p.vel.x += Math.sin(p.life * 5) * dt * 0.8;
          p.mesh.rotation.x += dt * 2.5;
          p.mesh.rotation.y += dt * 1.8;
          if (p.life <= 0) p.mesh.visible = false;
        } else if (hasJacarandas && Math.random() < 0.06) {
          p.life = 2.4 + Math.random() * 1.2;
          p.mesh.position.set(
            busWorldPos.x + (Math.random() - 0.5) * 26,
            busWorldPos.y + 6 + Math.random() * 4,
            busWorldPos.z + 8 + Math.random() * 24
          );
          p.vel.set((Math.random() - 0.5) * 1.2, -1.4 - Math.random() * 0.6, -0.5);
          p.mesh.visible = true;
        }
      }
    }
  };

  return { stopVisuals, potholes, particles, clouds, shops, pumps, garages, update: houseChunks.update };
}