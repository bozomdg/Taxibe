import * as THREE from 'three';
import { TaxibeLine } from '../data/madagascarData';
import {
  createAsphaltTexture,
  createBrickTexture,
  createLateriteTexture,
  createGrassTexture,
  createPuffTexture,
  createRicePaddyTexture,
  createRoofTileTexture,
  createWaterMaterial
} from './proceduralTextures';
import { RoadQuery } from './vehiclePhysics';
import { ArticulatedPersonRig, createArticulatedPerson, createZebuCart } from './malagasyCharacters';
import { STADIUM_RX, STADIUM_RZ, type TanaSectors, isOpenLand, lakePlacement, makeLakeBasin } from './tanaGeo';
import { mergeRigid } from './mergeRigid';
import { newPerson, type Person } from './people';
import type { Obstacle } from './city/cityStreamer';
import { crossingZs, ikopaLevel, makeGroundHeight, makeTerrainSampler, terrainRelief } from './roadOverhaul';
import { createSignTexture } from './realMap/realMapTextures';
import { leafCrown, leafMaterial } from './streetProps';
import { glowMaterial } from './render/atmosphere';
import { applyTerrainBlend, valueNoise2 } from './render/terrainMaterial';
import { WORLD_Z0, WORLD_Z_AFTER, inApronOpening, inRingSpan, inTerminusFootprint, roadTermini } from './terminus';
import {
  PotholeField,
  buildPotholeMeshes,
  generateLineHoles,
  patchRoadMaterial
} from './road/potholes';

/** Demi-largeur de la chaussée des lignes (m) */
export const LINE_ROAD_HALF_WIDTH = 6.2;
/** Pas des sections du ruban de chaussée (m) */
const ROAD_STEP_Z = 6;
/** Le ruban de chaussée et le terrain couvrent aussi les routes au-delà des terminus */
const ROAD_Z_START = WORLD_Z0;
/** Surélévation du ruban de chaussée au-dessus de getRoadY */
const ROAD_LIFT = 0.04;
/** Peinture routière : 6 mm au-dessus de la chaussée + décalage de profondeur */
const ROAD_PAINT_LIFT = ROAD_LIFT + 0.006;

function roadPaintMaterial(color: number, map?: THREE.Texture): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color,
    map: map ?? null,
    roughness: 0.66,
    metalness: 0,
    transparent: !!map,
    depthWrite: !map,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  m.userData.noWeathering = true;
  return m;
}

/** Baie d'arrêt peinte : cadre jaune en tirets et inscription au sol (4,2 × 18 m) */
let stopBayTexture: THREE.CanvasTexture | null = null;
function getStopBayTexture(): THREE.CanvasTexture {
  if (stopBayTexture) return stopBayTexture;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 1024;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 1024);
  const pxPerM = 1024 / 18;
  const paint = (x: number, y: number, w: number, h: number) => {
    // Peinture usée : quelques manques
    ctx.fillStyle = 'rgba(242,190,48,0.92)';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(0,0,0,1)';
    ctx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < (w * h) / 60; i++) {
      const px = x + ((i * 37) % Math.max(1, w));
      const py = y + ((i * 91) % Math.max(1, h));
      ctx.globalAlpha = 0.25 + ((i * 13) % 7) / 14;
      ctx.fillRect(px, py, 2, 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };
  const line = Math.round(0.14 * pxPerM);
  // Bords longs en tirets (1 m peint, 0,6 m vide), bords courts pleins
  for (let y = 0; y < 1024; y += 1.6 * pxPerM) {
    paint(0, y, line, pxPerM);
    paint(256 - line, y, line, pxPerM);
  }
  paint(0, 0, 256, line);
  paint(0, 1024 - line, 256, line);
  // Inscription lisible depuis le poste de conduite (lettres allongées)
  ctx.save();
  ctx.translate(128, 512);
  ctx.scale(1, 2.4);
  ctx.fillStyle = 'rgba(242,190,48,0.9)';
  ctx.font = 'bold 54px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ARRÊT', 0, -34);
  ctx.font = 'bold 40px sans-serif';
  ctx.fillText('TAXI-BE', 0, 30);
  ctx.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  stopBayTexture = t;
  return t;
}

/**
 * Hauteur exacte du ruban de chaussée au point monde (x, z) : les sections du ruban sont
 * perpendiculaires à la route (et non alignées sur l'axe x), puis interpolées linéairement.
 */
export function makeRoadSurfaceSampler(road: RoadQuery) {
  return (x: number, z: number): number => {
    let zc = z;
    for (let it = 0; it < 3; it++) {
      const m = road.getRoadSlopeX(zc);
      const len = Math.hypot(m, 1);
      const nx = 1 / len;
      const nz = -m / len;
      const s = (x - road.getRoadX(zc)) * nx + (z - zc) * nz;
      zc = z - nz * s;
    }
    const f = (zc - ROAD_Z_START) / ROAD_STEP_Z;
    const i = Math.floor(f);
    const z0 = ROAD_Z_START + i * ROAD_STEP_Z;
    const y0 = road.getRoadY(z0);
    const y1 = road.getRoadY(z0 + ROAD_STEP_Z);
    return y0 + (y1 - y0) * (f - i) + ROAD_LIFT;
  };
}

/** Indices fournis par la trame de route réelle d'Antananarivo (tanaGeo) */
export interface TanaWorldHints {
  sectors: TanaSectors;
  stopZ: Record<string, number>;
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
  /** Ceux qui attendent un taxibe de l'aller (1, trottoir −x) ou du retour (−1) */
  waiting: Record<1 | -1, Person[]>;
  alightingRigs: ArticulatedPersonRig[];
  boardedThisLap: boolean;
  alightedThisLap: boolean;
  gpsCoords: string;
}

export interface ParticleSystem {
  update: (
    dt: number,
    exhaustWorldPos: THREE.Vector3,
    isThrottle: boolean,
    speedMs: number,
    isDusty: boolean,
    busWorldPos: THREE.Vector3,
    hasJacarandas: boolean,
    /** Sens de marche le long de z : 1 à l'aller, -1 au retour */
    dir: number
  ) => void;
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
  solids: Obstacle[],
  tana?: TanaWorldHints
): { roadMat: THREE.MeshStandardMaterial; isCobble: boolean } {
  const zStart = ROAD_Z_START;
  const zEnd = routeLength + WORLD_Z_AFTER;
  const termini = roadTermini(road);
  const stepZ = ROAD_STEP_Z;
  const numSteps = Math.floor((zEnd - zStart) / stepZ);
  const roadHalfW = LINE_ROAD_HALF_WIDTH;
  const curbW = 1.05;

  const isCobble = line.id === 'ligne-194';
  const roadTex = createAsphaltTexture(line.roadHex, isCobble);
  roadTex.repeat.set(1, 1);

  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    roughness: isCobble ? 0.85 : 0.82,
    metalness: 0.05
  });

  const roadPos: number[] = [];
  const roadUvs: number[] = [];
  const roadIdx: number[] = [];

  for (let i = 0; i <= numSteps; i++) {
    const z = zStart + i * stepZ;
    const rx = road.getRoadX(z);
    const ry = road.getRoadY(z) + ROAD_LIFT;
    const slopeX = road.getRoadSlopeX(z);
    const len = Math.hypot(slopeX, 1);
    const nx = 1 / len;
    const nz = -slopeX / len;

    roadPos.push(rx + nx * roadHalfW, ry, z + nz * roadHalfW);
    roadPos.push(rx - nx * roadHalfW, ry, z - nz * roadHalfW);

    const v = (z - zStart) / 6.5;
    roadUvs.push(0, v);
    roadUvs.push(1, v);

    if (i < numSteps) {
      const b = i * 2;
      roadIdx.push(b, b + 1, b + 2);
      roadIdx.push(b + 1, b + 3, b + 2);
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
  roadGeo.setIndex(roadIdx);
  roadGeo.computeVertexNormals();

  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  worldGroup.add(roadMesh);

  // Dashed center line
  const dashCount = Math.floor(numSteps / 2);
  const dashMesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.2, stepZ * 0.88),
    roadPaintMaterial(0xe39b2f),
    dashCount
  );
  dashMesh.receiveShadow = true;
  const dummy = new THREE.Object3D();
  let nDash = 0;
  for (let k = 0; k < dashCount; k++) {
    const z = zStart + k * 2 * stepZ + stepZ * 0.5;
    if (inRingSpan(termini, z, 24)) continue;
    const i = nDash++;
    const rx = road.getRoadX(z);
    const ry = road.getRoadY(z) + ROAD_PAINT_LIFT;
    const yaw = Math.atan2(road.getRoadSlopeX(z), 1);
    const pitch = -Math.atan2((road.getRoadY(z + 1) - road.getRoadY(z - 1)) / 2, 1);

    dummy.position.set(rx, ry, z);
    dummy.rotation.order = 'YXZ';
    dummy.rotation.set(-Math.PI / 2 + pitch, yaw, 0);
    dummy.updateMatrix();
    dashMesh.setMatrixAt(i, dummy.matrix);
  }
  dashMesh.count = nDash;
  dashMesh.instanceMatrix.needsUpdate = true;
  worldGroup.add(dashMesh);

  // Passages piétons : après chaque arrêt et là où les gens traversent (RN7 et rizières : des zébus, sans bandes)
  const stopZs = tana ? Object.values(tana.stopZ) : line.stops.map((s) => s.distanceMeters);
  const zebraGeo = new THREE.PlaneGeometry(0.55, 2.2);
  const zebraZs = stopZs.map((sz) => sz + 11.5).concat(
    crossingZs(routeLength).filter((z) => line.id !== 'kofmad-rn7' && !isOpenLand(tana?.sectors, z))
  );
  const zebraCount = zebraZs.length * 9;
  if (zebraCount > 0) {
    const zebraMesh = new THREE.InstancedMesh(zebraGeo, roadPaintMaterial(0xdedad1), zebraCount);
    zebraMesh.receiveShadow = true;
    let zIdx = 0;
    for (const cwZ of zebraZs) {
      if (cwZ >= routeLength - 15) continue;
      const rx = road.getRoadX(cwZ);
      const ry = road.getRoadY(cwZ) + ROAD_PAINT_LIFT;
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
        new THREE.MeshStandardMaterial({ color: 0xe7dfd3, roughness: 0.85 }),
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
    for (let z = 45 - 48 * 18; z < routeLength + WORLD_Z_AFTER - 60; z += 48) {
      if (
        line.id === 'ligne-119' &&
        z > tana.sectors.tunnelStart - 12 &&
        z < tana.sectors.tunnelEnd + 12
      ) {
        continue;
      }
      const side = Math.floor(z / 48) % 2 === 0 ? 1 : -1;
      if (z > routeLength - 40 || z < 45) {
        const lx = road.getRoadX(z) + side * 7.35;
        if (inTerminusFootprint(termini, lx, z, 4)) continue;
      }
      lampSpots.push({
        x: road.getRoadX(z) + side * 7.35,
        y: road.getRoadY(z) + 0.08,
        z,
        yaw: Math.atan2(road.getRoadSlopeX(z), 1),
        side
      });
    }
    if (lampSpots.length > 0) {
      const poleMesh = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.08, 0.13, 6.2, 6),
        new THREE.MeshStandardMaterial({ color: 0x374151, metalness: 0.65, roughness: 0.45 }),
        lampSpots.length
      );
      const lampHeadMesh = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1.1, 0.18, 0.32),
        glowMaterial(0xf1f5f9, 0xffd166),
        lampSpots.length
      );
      lampSpots.forEach((lp, i) => {
        dummy.rotation.order = 'YXZ';
        dummy.rotation.set(0, lp.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(lp.x, lp.y + 3.1, lp.z);
        dummy.updateMatrix();
        poleMesh.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lp.x - lp.side * 0.45, lp.y + 6.15, lp.z);
        dummy.updateMatrix();
        lampHeadMesh.setMatrixAt(i, dummy.matrix);
        solids.push({ x: lp.x, z: lp.z, r: 0.13 });
      });
      poleMesh.instanceMatrix.needsUpdate = true;
      lampHeadMesh.instanceMatrix.needsUpdate = true;
      worldGroup.add(poleMesh, lampHeadMesh);
    }
  }

  // Curbs
  const curbGeo = new THREE.BoxGeometry(curbW, 0.34, stepZ + 0.15);
  const curbRed = new THREE.InstancedMesh(
    curbGeo,
    new THREE.MeshStandardMaterial({ color: 0x8d877d, roughness: 0.88 }),
    numSteps
  );
  const curbWhite = new THREE.InstancedMesh(
    curbGeo,
    new THREE.MeshStandardMaterial({ color: 0xa39d92, roughness: 0.88 }),
    numSteps
  );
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

    if (inRingSpan(termini, z, 19.2)) continue;
    const target = i % 2 === 0 ? curbRed : curbWhite;

    dummy.rotation.order = 'YXZ';
    dummy.rotation.set(pitch, yaw, 0);

    for (const side of [1, -1]) {
      if (inApronOpening(termini, z, side, -0.5)) continue;
      dummy.position.set(
        rx + side * nx * (roadHalfW + curbW * 0.45),
        ry,
        z + side * nz * (roadHalfW + curbW * 0.45)
      );
      dummy.updateMatrix();
      if (i % 2 === 0) target.setMatrixAt(lr++, dummy.matrix);
      else target.setMatrixAt(lw++, dummy.matrix);
    }
  }
  curbRed.count = lr;
  curbWhite.count = lw;
  curbRed.instanceMatrix.needsUpdate = true;
  curbWhite.instanceMatrix.needsUpdate = true;
  curbRed.receiveShadow = true;
  curbWhite.receiveShadow = true;
  worldGroup.add(curbRed);
  worldGroup.add(curbWhite);

  // Sol : herbe rase des Hautes Terres et latérite mêlées (render/terrainMaterial),
  // textures en tuiles de 8 m posées en coordonnées route
  const lateriteTex = createLateriteTexture(line.groundHex);
  lateriteTex.repeat.set(1, 1);
  const grassTex = createGrassTexture();
  grassTex.anisotropy = 8;
  const terrainMat = new THREE.MeshStandardMaterial({
    map: lateriteTex,
    roughness: 0.94,
    metalness: 0.02
  });
  applyTerrainBlend(terrainMat, grassTex);
  const lakeLK = line.hasLakeAnosy ? lakePlacement(tana?.sectors, road) : null;
  const lakeBasinW = lakeLK ? makeLakeBasin(tana?.sectors, road) : null;
  const lakeSideW = tana ? tana.sectors.lakeSide : 1;

  // Relief partagé avec roadOverhaul : maisons, arbres et étals tombent pile sur ce maillage
  const relief = terrainRelief(line, tana?.sectors, road);
  const offsets = relief.cols;
  const roadColIdx = offsets.findIndex((o) => Math.abs(o) < 8);
  const cols = offsets.length;
  const tPos: number[] = [];
  const tUvs: number[] = [];
  const tEarth: number[] = [];
  const tIdx: number[] = [];

  for (let i = 0; i <= numSteps; i++) {
    const z = zStart + i * stepZ;
    const rx = road.getRoadX(z);
    const ry = road.getRoadY(z);
    const slopeX = road.getRoadSlopeX(z);
    const len = Math.hypot(slopeX, 1);
    const nx = 1 / len;
    const nz = -slopeX / len;

    const hs = offsets.map((off) => relief.hAt(z, off));
    for (let c = 0; c < cols; c++) {
      const off = offsets[c];
      const h = hs[c];
      const wx = rx + nx * off;
      const wz = z + nz * off;
      tPos.push(wx, ry + h, wz);
      tUvs.push(off / 8, z / 8);

      // Part de terre nue : plaques au hasard, talus raides érodés, accotements poussiéreux,
      // pelouses autour du lac Anosy, rizières vertes
      const c0 = Math.max(0, c - 1);
      const c1 = Math.min(cols - 1, c + 1);
      const slope = Math.abs(hs[c1] - hs[c0]) / Math.max(1, Math.abs(offsets[c1] - offsets[c0]));
      let e =
        0.2 +
        (valueNoise2(wx * 0.011, wz * 0.011) - 0.5) * 0.75 +
        (valueNoise2(wx * 0.043 + 7.3, wz * 0.043) - 0.5) * 0.35 +
        Math.min(0.5, Math.max(0, slope - 0.35) * 0.6);
      if (Math.abs(off) <= 14.5) e = Math.max(e, 0.72);
      if (lakeBasinW && Math.sign(off) === lakeSideW) {
        const w = lakeBasinW(wx, wz);
        e = e * (1 - w) + 0.05 * w;
      }
      if (line.hasRicePaddies && (tana ? Math.abs(off) > 12 : off < -12) && h < -1.7) e = 0.04;
      tEarth.push(Math.min(1, Math.max(0, e)));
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
  terrainGeo.setAttribute('earth', new THREE.Float32BufferAttribute(tEarth, 1));
  terrainGeo.setIndex(tIdx);
  terrainGeo.computeVertexNormals();

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  worldGroup.add(terrainMesh);

  return { roadMat, isCobble };
}

/**
 * 3D Arched Analakely Colonial Arcade (legacy procedural fallback).
 */
export function createAnalakelyArcade(
  brickMat: THREE.MeshStandardMaterial,
  roofMat: THREE.MeshStandardMaterial,
  windowMat: THREE.Material,
  seed: number
): THREE.Group {
  const arcade = new THREE.Group();
  const w = 14.0;
  const h = 8.6;
  const d = 7.4;

  const archShape = new THREE.Shape();
  archShape.moveTo(-w / 2, 0);
  archShape.lineTo(w / 2, 0);
  archShape.lineTo(w / 2, h * 0.44);
  archShape.lineTo(-w / 2, h * 0.44);
  archShape.closePath();

  [-4.2, 0, 4.2].forEach((ax) => {
    const hole = new THREE.Path();
    hole.moveTo(ax - 1.35, 0);
    hole.lineTo(ax - 1.35, 2.2);
    hole.absarc(ax, 2.2, 1.35, Math.PI, 0, true);
    hole.lineTo(ax + 1.35, 0);
    hole.closePath();
    archShape.holes.push(hole);
  });

  const frontWallGeo = new THREE.ExtrudeGeometry(archShape, {
    depth: 0.55,
    bevelEnabled: false
  });
  const frontWall = new THREE.Mesh(frontWallGeo, brickMat);
  frontWall.position.set(0, 0, d * 0.5 - 0.55);
  frontWall.castShadow = true;
  arcade.add(frontWall);

  const innerShop = new THREE.Mesh(
    new THREE.BoxGeometry(w - 0.3, h * 0.43, d * 0.72),
    new THREE.MeshStandardMaterial({ color: 0x261c18, roughness: 0.9 })
  );
  innerShop.position.set(0, h * 0.215, -d * 0.12);
  arcade.add(innerShop);

  const upper = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.56, d), brickMat);
  upper.position.set(0, h * 0.72, 0);
  upper.castShadow = true;
  upper.receiveShadow = true;
  arcade.add(upper);

  const cornice = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.4, 0.28, d + 0.4),
    new THREE.MeshStandardMaterial({ color: 0xfaf6f0, roughness: 0.7 })
  );
  cornice.position.set(0, h * 0.45, 0);
  arcade.add(cornice);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.74, 2.9, 4), roofMat);
  roof.scale.set(1, 1, 0.62);
  roof.position.y = h + 1.4;
  roof.rotation.y = Math.PI / 4;
  arcade.add(roof);

  const frameMat = new THREE.MeshStandardMaterial({ color: 0xfaf6f0, roughness: 0.65 });
  for (let wi = -2; wi <= 2; wi++) {
    const wx = wi * 2.55;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.28, 1.65, 0.14), frameMat);
    frame.position.set(wx, h * 0.72, d * 0.5 + 0.02);
    arcade.add(frame);

    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 1.38), windowMat);
    win.position.set(wx, h * 0.72, d * 0.5 + 0.1);
    arcade.add(win);
  }

  const parasolColors = [0xe05a2b, 0xf4a236, 0x2e8b57, 0x2563eb, 0xec4899];
  for (let u = -1; u <= 1; u++) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 6), frameMat);
    pole.position.set(u * 3.8, 1.2, d * 0.68);
    arcade.add(pole);

    const canopy = new THREE.Mesh(
      new THREE.ConeGeometry(1.48, 0.65, 8),
      new THREE.MeshStandardMaterial({
        color: parasolColors[(seed + u + 3) % parasolColors.length],
        roughness: 0.7
      })
    );
    canopy.position.set(u * 3.8, 2.35, d * 0.68);
    canopy.castShadow = true;
    arcade.add(canopy);
  }

  return arcade;
}

/**
 * Detailed 3D Trano Gasy house with stone plinth, recessed window frames, shutters & sculpted wooden varangue.
 */
export function createTranoGasyHouse(
  seed: number,
  brickMats: THREE.MeshStandardMaterial[],
  roofMat: THREE.MeshStandardMaterial,
  woodMat: THREE.MeshStandardMaterial,
  windowMat: THREE.Material
): THREE.Group {
  const house = new THREE.Group();
  const w = 4.6 + (seed % 3) * 0.8;
  const d = 5.4 + (seed % 2) * 1.1;
  const h = 6.4 + (seed % 3) * 2.0;

  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.4, 0.8, d + 0.4),
    new THREE.MeshStandardMaterial({ color: 0x57534e, roughness: 0.92 })
  );
  plinth.position.y = 0.4;
  house.add(plinth);

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    brickMats[seed % brickMats.length]
  );
  body.position.y = 0.8 + h * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  house.add(body);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.82, 3.2, 4), roofMat);
  roof.position.y = 0.8 + h + 1.55;
  roof.rotation.y = Math.PI / 4;
  roof.castShadow = true;
  house.add(roof);

  const varY = 0.8 + h * 0.52;
  const balcony = new THREE.Mesh(new THREE.BoxGeometry(w + 0.9, 0.22, d + 0.9), woodMat);
  balcony.position.y = varY;
  house.add(balcony);

  const topRail = new THREE.Mesh(new THREE.BoxGeometry(w + 0.85, 0.09, 0.1), woodMat);
  topRail.position.set(0, varY + 0.65, (d + 0.8) * 0.5);
  house.add(topRail);

  for (let b = -3; b <= 3; b++) {
    const baluster = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.58, 0.08), woodMat);
    baluster.position.set((b / 3) * (w * 0.45), varY + 0.36, (d + 0.8) * 0.5);
    house.add(baluster);
  }

  [-1, 1].forEach((px) => {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.24, h + 0.2, 0.24), woodMat);
    pillar.position.set(px * (w * 0.5 + 0.25), 0.8 + h * 0.5, d * 0.5 + 0.25);
    house.add(pillar);
  });

  const shutterMat = new THREE.MeshStandardMaterial({ color: 0x2e8b57, roughness: 0.7 });
  [0.3, 0.74].forEach((yf) => {
    [-w * 0.24, w * 0.24].forEach((wx) => {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.24, 0.1), woodMat);
      frame.position.set(wx, 0.8 + h * yf, d * 0.5 + 0.02);
      house.add(frame);

      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 1.06), windowMat);
      win.position.set(wx, 0.8 + h * yf, d * 0.5 + 0.08);
      house.add(win);

      [-0.48, 0.48].forEach((sx) => {
        const sh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.15, 0.08), shutterMat);
        sh.position.set(wx + sx, 0.8 + h * yf, d * 0.5 + 0.05);
        house.add(sh);
      });
    });
  });

  mergeRigid(house);
  return house;
}

/**
 * 67Ha / Urban Multi-Story Concrete-and-Ochre Apartment Block ("Cité 67 Ha").
 */
export function create67HaBlock(seed: number, windowMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const colors = [0xe7d8c3, 0xd9b89c, 0xcbd5e1, 0xe2c08d];
  const wallMat = new THREE.MeshStandardMaterial({
    color: colors[seed % colors.length],
    roughness: 0.85
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xe05a2b, roughness: 0.7 });

  const w = 12;
  const h = 13 + (seed % 3) * 3;
  const d = 8;

  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
  body.position.y = h * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const floors = Math.floor(h / 3.2);
  for (let f = 1; f < floors; f++) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.35, d + 0.6), trimMat);
    band.position.y = f * 3.2;
    g.add(band);

    for (let wi = -2; wi <= 2; wi++) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.3), windowMat);
      win.position.set(wi * 2.1, f * 3.2 + 1.3, d * 0.5 + 0.04);
      g.add(win);
    }
  }
  return g;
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
 * Digue de l'Ikopa (RN7) : la rivière de part et d'autre, et un garde-corps au bord extérieur
 * des accotements, pour que les voyageurs de l'arrêt restent du côté de la route.
 */
function createIkopaRiverBridge(road: RoadQuery): THREE.Group {
  const g = new THREE.Group();
  const edge = (z: number, off: number) => {
    const m = road.getRoadSlopeX(z);
    const len = Math.hypot(m, 1);
    return new THREE.Vector3(road.getRoadX(z) + off / len, road.getRoadY(z), z - (m * off) / len);
  };

  // Nappe en biais, comme le relief : elle monte sur la rive amont et finit dans la digue aval
  const surface = new THREE.PlaneGeometry(1, 1, 1, 28);
  for (let i = 0; i < surface.attributes.position.count; i++) {
    const p = edge(324 - Math.floor(i / 2) * 6, i % 2 ? -480 : 480);
    surface.attributes.position.setXYZ(i, p.x, ikopaLevel(road), p.z);
    surface.attributes.uv.setXY(i, p.x, p.z);
  }
  surface.computeVertexNormals();
  g.add(new THREE.Mesh(surface, createWaterMaterial(0x35525a, 1 / 20, 1 / 20)));

  const STEP = 3;
  const spans = 47;
  const rails = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xcdc7ba, roughness: 0.9 }), spans * 8);
  const bar = new THREE.Object3D();
  for (let i = 0; i < spans * 2; i++) {
    const z = 180 + (i >> 1) * STEP;
    const off = i % 2 ? 9.7 : -9.7;
    const a = edge(z, off);
    const b = edge(z + STEP, off);
    // Un poteau, deux lisses et la main courante : [avancée, hauteur, largeur, épaisseur, longueur]
    [[0, 0.55, 0.24, 1.1, 0.24], [0.5, 0.42, 0.1, 0.12, STEP], [0.5, 0.74, 0.1, 0.12, STEP], [0.5, 1.1, 0.3, 0.12, STEP]].forEach(([t, y, sx, sy, sz], k) => {
      bar.position.lerpVectors(a, b, t).y += y;
      bar.lookAt(b.x, b.y + y, b.z);
      bar.scale.set(sx, sy, sz * 1.02);
      bar.updateMatrix();
      rails.setMatrixAt(i * 4 + k, bar.matrix);
    });
  }
  rails.castShadow = rails.receiveShadow = true;
  g.add(rails);
  return g;
}

/** Baie d'un mur : [centre, bas, largeur, hauteur] ; ronde si la largeur égale la hauteur */
export type Bay = [number, number, number, number];

/** Mur épais (contour en mètres) percé de vraies baies, en plein cintre ou en ogive */
export function piercedWall(outline: [number, number][], bays: Bay[], mat: THREE.Material, depth = 0.5, pointed = false): THREE.Mesh {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  shape.holes = bays.map(([x, y, w, h]) => {
    const r = w / 2;
    const hole = new THREE.Path();
    if (w === h) return hole.absarc(x, y + r, r, 0, Math.PI * 2, true);
    const spring = y + h - (pointed ? w * 0.75 : r);
    hole.moveTo(x - r, y).lineTo(x - r, spring);
    if (pointed) hole.quadraticCurveTo(x - r, y + h - w * 0.2, x, y + h).quadraticCurveTo(x + r, y + h - w * 0.2, x + r, spring);
    else hole.absarc(x, spring, r, Math.PI, 0, true);
    return hole.lineTo(x + r, y);
  });
  const wall = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 5 }), mat);
  wall.castShadow = wall.receiveShadow = true;
  return wall;
}

/** Corps de bâtiment : un mur percé par face [largeur, distance à l'axe, baies], et l'intérieur derrière */
export function piercedBody(faces: [number, number, Bay[]][], height: number, wall: THREE.Material, inside: THREE.Material, pointed = false): THREE.Group {
  const body = new THREE.Group();
  faces.forEach(([w, out, bays], k) => {
    const side = new THREE.Group();
    side.rotation.y = (k / faces.length) * Math.PI * 2;
    const skin = piercedWall([[-w / 2, 0], [w / 2, 0], [w / 2, height], [-w / 2, height]], bays, wall, 0.5, pointed);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(w, height), inside);
    skin.position.z = out - 0.5;
    back.position.set(0, height / 2, out - 0.5);
    side.add(skin, back);
    body.add(side);
  });
  return body;
}

/** Granit appareillé des monuments : blocs de 60 × 30 cm sur les murs percés (UV en mètres) */
export function graniteMaterial(): THREE.MeshStandardMaterial {
  const map = createBrickTexture('#b3a28c', 0.25);
  map.repeat.setScalar(1 / 4.8);
  return new THREE.MeshStandardMaterial({ map, roughness: 0.9 });
}

/** Kianja Barea : ovale blanc plissé qui finit en pointes, gradins vert et rouge, portique d'entrée en `gateAt` */
export function createMahamasinaStadium(gateAt = new THREE.Vector3(STADIUM_RX + 8, 0, 0)): THREE.Group {
  const g = new THREE.Group();
  const std = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.65, side: THREE.DoubleSide });
  const N = 36;
  const H = 13;
  const at = (k: number, y: number, out: number) => {
    const a = (k / N) * Math.PI * 2;
    return [(STADIUM_RX + out) * Math.cos(a), y, (STADIUM_RZ + out) * Math.sin(a)];
  };
  const folds: number[] = [];
  const screens: number[] = [];
  for (let k = 0; k < N; k++) {
    const left = at(k, H, 1.6);
    const right = at(k + 1, H, 1.6);
    const ridge = at(k + 0.5, H - 0.4, 3.8);
    const peak = at(k + 0.5, H + 2.6, 0.4);
    const foot = at(k + 0.5, 1.6, 0.8);
    folds.push(...left, ...ridge, ...foot, ...ridge, ...right, ...foot, ...left, ...peak, ...ridge, ...ridge, ...peak, ...right);
    screens.push(...left, ...foot, ...at(k - 0.5, 1.6, 0.8));
  }
  const skin = (points: number[], color: number) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, std(color));
    mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh);
  };
  skin(folds, 0xf1f0ec);
  skin(screens, 0x6d737b);

  // Anneaux de l'ovale : socle, gradins bas et haut [rayon haut, rayon bas, y bas, y haut, couleur]
  const rings = [
    [1, 1, -2, 1.7, 0x9c9a94],
    [0.78, 0.6, 0.6, 5.4, 0x1f8a4c],
    [0.98, 0.78, 5.4, 12, 0xc03a2b]
  ];
  for (const [top, bottom, y0, y1, color] of rings) {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(top, bottom, y1 - y0, N, 1, true), std(color));
    ring.scale.set(STADIUM_RX, 1, STADIUM_RZ);
    ring.position.y = (y0 + y1) / 2;
    g.add(ring);
  }
  const pitch = new THREE.Mesh(new THREE.CircleGeometry(0.62, N).rotateX(-Math.PI / 2), std(0x4d8f3c));
  pitch.scale.set(STADIUM_RX, 1, STADIUM_RZ);
  pitch.position.y = 0.7;
  g.add(pitch);

  const steel = std(0x8d949b);
  const truss = new THREE.Mesh(new THREE.TorusGeometry(1, 0.005, 4, N * 2).rotateX(Math.PI / 2), steel);
  truss.scale.set(STADIUM_RX, 40, STADIUM_RZ);
  truss.position.y = H + 2.9;
  g.add(truss);

  const lamp = glowMaterial(0xd9dbd6, 0xfff3c4);
  for (const k of [6.5, 11.5, 24.5, 29.5]) {
    const [x, , z] = at(k, 0, 6);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.6, 27, 8), steel);
    mast.position.set(x, 13.5, z);
    const head = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.8, 0.6), lamp);
    head.position.set(x, 27.5, z);
    head.rotation.y = Math.atan2(x, z);
    g.add(mast, head);
  }

  // Portique d'entrée, tourné vers les bus qui quittent le terminus
  const gate = new THREE.Group();
  const black = std(0x1d1d20);
  for (const x of [-5, 5]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.7, 6.6, 0.7), black);
    post.position.set(x, 2.8, 0);
    gate.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(10.7, 2.2, 0.7), black);
  beam.position.y = 5.6;
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 1.88),
    new THREE.MeshStandardMaterial({ map: createSignTexture('KIANJA BAREA MAHAMASINA'), roughness: 0.6 })
  );
  sign.position.set(0, 5.6, 0.37);
  gate.add(beam, sign);
  gate.position.copy(gateAt);
  gate.rotation.y = Math.PI * 0.8;
  g.add(gate);

  mergeRigid(g);
  return g;
}

/** Rova Manjakamiadana : trois étages d'arches (sept en long, cinq en large) et quatre tours d'angle */
export function createRovaPalace(): THREE.Group {
  const rova = new THREE.Group();
  const stone = graniteMaterial();
  const inside = glowMaterial(0x2a2521, 0xffb454);
  const shingles = new THREE.MeshStandardMaterial({ color: 0x3d2c26, roughness: 0.85 });
  const zinc = new THREE.MeshStandardMaterial({ color: 0x6a737d, roughness: 0.6 });
  const put = (mesh: THREE.Object3D, x: number, y: number, z: number) => {
    mesh.position.set(x, y, z);
    rova.add(mesh);
  };
  const slab = (w: number, h: number, d: number, x: number, y: number, z: number) => put(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), stone), x, y, z);
  const arcades = (count: number) =>
    [[0.6, 2.8], [4.9, 3.3], [9.3, 3.3]].flatMap(([y, h]) => Array.from({ length: count }, (_, i): Bay => [(i - (count - 1) / 2) * 2.35, y, 1.5, h]));

  const long: [number, number, Bay[]] = [21, 8, arcades(7)];
  const short: [number, number, Bay[]] = [15, 11, arcades(5)];
  put(piercedBody([long, short, long, short], 13.6, stone, inside), 0, 0, 0);
  for (const y of [4.1, 8.5]) slab(22.4, 0.35, 16.4, 0, y, 0);
  slab(23, 0.6, 17, 0, 13.6, 0);
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.22, Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4), shingles);
  roof.scale.set(18, 7.5, 12);
  put(roof, 0, 17.6, 0);

  const openings: Bay[] = [[0, 5, 1, 2.4], [0, 9.4, 1, 2.4], [0, 13.2, 1.3, 1.3], [-0.6, 15.6, 0.8, 2.4], [0.6, 15.6, 0.8, 2.4]];
  for (const x of [-11, 11])
    for (const z of [-8, 8]) {
      put(piercedBody([4.4, 3.4, 4.4, 3.4].map((w): [number, number, Bay[]] => [w, 2.2, openings]), 19.4, stone, inside), x, 0, z);
      slab(5.4, 0.6, 5.4, x, 19.5, z);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(2, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.6, 1), zinc);
      put(dome, x, 19.8, z);
    }

  mergeRigid(rova);
  return rova;
}

/**
 * Branching Jacaranda Tree with sculpted trunk limbs & lush purple blossom crown.
 */
export function createJacarandaTree(seed: number): THREE.Group {
  const tree = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3525, roughness: 0.92 });
  const violetShades = [0x7c3aed, 0x8b5cf6, 0x9333ea, 0xa78bfa];
  const blossomMat = new THREE.MeshStandardMaterial({
    color: violetShades[seed % violetShades.length],
    roughness: 0.72
  });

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
    const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), blossomMat);
    puff.position.set(px, py, pz);
    puff.scale.set(1.22, 0.72, 1.22);
    puff.castShadow = true;
    tree.add(puff);
  });

  const carpet = new THREE.Mesh(
    new THREE.CircleGeometry(2.8, 12),
    new THREE.MeshBasicMaterial({ color: 0xa78bfa, transparent: true, opacity: 0.4 })
  );
  carpet.rotation.x = -Math.PI / 2;
  carpet.position.y = 0.08;
  tree.add(carpet);

  return tree;
}

const plantMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide });
let ravinala: THREE.Group | undefined;
let pine: THREE.Group | undefined;
let kilnBody: THREE.Group | undefined;
let kilnSmoke: THREE.Texture;

/** Arbre du voyageur : éventail de longs pétioles clairs portant des feuilles déchirées par le vent. */
export function createRavinalaTree(): THREE.Group {
  if (!ravinala) {
    ravinala = new THREE.Group();
    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, color: number, y: number) => {
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color }));
      mesh.position.y = y;
      mesh.castShadow = true;
      parent.add(mesh);
    };
    // Pied enterré d'un mètre : les bas-côtés sont en pente
    add(ravinala, new THREE.CylinderGeometry(0.17, 0.28, 4.4, 8), 0x85735e, 1.2);
    const LEAVES = 19;
    for (let i = 0; i < LEAVES; i++) {
      const leaf = new THREE.Group();
      leaf.position.set(0, 3.1, ((i % 2) - 0.5) * 0.2);
      leaf.rotation.z = (i / (LEAVES - 1) - 0.5) * 2.7;
      ravinala.add(leaf);
      add(leaf, new THREE.CylinderGeometry(0.03, 0.07, 2.4, 5), 0xb3b768, 1.2);
      // Limbe en lanières (12 sommets par bande) : elles s'écartent vers le bord et retombent inégalement
      const blade = new THREE.PlaneGeometry(1, 2.5, 2, 14).toNonIndexed();
      const p = blade.attributes.position;
      for (let v = 0; v < p.count; v++) {
        const strip = Math.floor(v / 12);
        const mid = 1.25 - ((strip + 0.5) * 2.5) / 14;
        const t = p.getY(v) / 2.5 + 0.5;
        const edge = Math.abs(p.getX(v)) * 2;
        const tear = Math.abs(Math.sin(strip * 7.3 + i * 3.1 + Math.sign(p.getX(v))));
        p.setX(v, p.getX(v) * 0.8 * Math.sqrt(Math.sin(Math.PI * (0.06 + t * 0.92))) * (0.75 + 0.25 * tear));
        p.setY(v, mid + (p.getY(v) - mid) * (1 - 0.5 * edge) + 0.07 * edge);
        p.setZ(v, Math.abs(p.getX(v)) * (0.3 + 0.7 * tear));
      }
      blade.computeVertexNormals();
      const old = i === 0 || i === LEAVES - 1;
      add(leaf, blade, old ? 0xa8934f : [0x5d9440, 0x6ea24a, 0x4f8539][i % 3], 3.4);
    }
    mergeRigid(ravinala, [], plantMat);
    // Les feuilles basses ploient sous leur poids
    const geo = (ravinala.children[0] as THREE.Mesh).geometry;
    const p = geo.attributes.position;
    for (let v = 0; v < p.count; v++) {
      const r = Math.hypot(p.getX(v), p.getY(v) - 3.1);
      if (p.getY(v) > 2 && r > 2) p.setY(v, p.getY(v) - (((r - 2) / 2.6) ** 2 * 1.1 * Math.abs(p.getX(v))) / r);
    }
  }
  return ravinala.clone();
}

/** Four à briques des bords de l'Ikopa (façade +z) : pile percée de trois foyers, qui fume, et briques crues à sécher. */
function createBrickKiln(): THREE.Group {
  if (!kilnBody) {
    kilnBody = new THREE.Group();
    const map = createBrickTexture('#a8583a');
    map.repeat.setScalar(1 / 1.9);
    const brick = new THREE.MeshStandardMaterial({ map, roughness: 0.92 });
    const straw = new THREE.MeshStandardMaterial({ color: 0xb59a5c, roughness: 1 });
    const add = (mesh: THREE.Mesh, x: number, y: number, z: number) => {
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      kilnBody!.add(mesh);
    };
    // Pieds enterrés d'un mètre : les bas-côtés sont en pente
    add(piercedWall([[-4.2, -1], [4.2, -1], [3.5, 4.2], [-3.5, 4.2]], [[-2.4, 0, 1, 1.6], [0, 0, 1, 1.6], [2.4, 0, 1, 1.6]], brick, 6), 0, 0, -3);
    add(new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.4, 5.5), new THREE.MeshStandardMaterial({ color: 0x7d5138, roughness: 1 })), 0, 4.3, 0);
    add(new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.6, 5), glowMaterial(0x6e2a12, 0xff7a24)), 0, 0.2, 0);
    for (const x of [5.6, 6.9, 8.2]) {
      add(piercedWall([[-0.25, -1], [0.25, -1], [0.25, 1], [-0.25, 1]], [], brick, 5.4), x, 0, -2.7);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.08, 5.7), straw), x, 1.04, 0);
    }
    mergeRigid(kilnBody);
    kilnSmoke = createPuffTexture();
  }
  const kiln = kilnBody.clone();
  for (let k = 0; k < 8; k++) {
    const puff = new THREE.Sprite(new THREE.SpriteMaterial({ map: kilnSmoke, color: 0x6b665f, transparent: true, depthWrite: false, rotation: k * 2 }));
    puff.position.y = 5;
    puff.onBeforeRender = () => {
      const t = (performance.now() / 12000 + k / 8) % 1;
      puff.position.set((k % 3) * 0.7 - 0.7 + t * t * 5, 4.2 + t * 11, k % 2 ? 0.6 : -0.6);
      puff.scale.setScalar(2.2 + t * 6);
      puff.material.opacity = 0.85 * Math.min(1, t * 6) * (1 - t);
    };
    kiln.add(puff);
  }
  return kiln;
}

/** Pin des Hautes Terres : houppier étagé et irrégulier. */
export function createPineTree(): THREE.Group {
  if (!pine) {
    pine = new THREE.Group();
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.26, 8.4, 6),
      new THREE.MeshStandardMaterial({ color: 0x7a5540, roughness: 0.9 })
    );
    trunk.position.y = 3.2;
    const crown = new THREE.Mesh(
      leafCrown([[0.3, 3.1, 0, 1.75], [-0.35, 4.3, 0.3, 1.5], [0.2, 5.4, -0.25, 1.2], [-0.1, 6.4, 0.1, 0.9], [0, 7.3, 0, 0.6]], 26, 1.15, [1, 0.55]),
      leafMaterial(0x55854f)
    );
    trunk.castShadow = crown.castShadow = true;
    pine.add(trunk, crown);
  }
  return pine.clone();
}

/**
 * Builds the entire Madagascar scenery with distinct changing biomes along each route.
 */
export function buildMalagasyWorld(
  scene: THREE.Scene,
  line: TaxibeLine,
  road: RoadQuery,
  routeLength: number,
  tana?: TanaWorldHints
): {
  stopVisuals: StopVisual[];
  potholeField: PotholeField;
  roadSurfaceY: (x: number, z: number) => number;
  particles: ParticleSystem;
  /** Poteaux, bornes et arbres des trottoirs : le taxibe s'y cogne */
  solids: Obstacle[];
} {
  const worldGroup = new THREE.Group();
  scene.add(worldGroup);
  const solids: Obstacle[] = [];

  const { roadMat, isCobble } = buildContinuousRoadAndTerrain(
    worldGroup,
    line,
    road,
    routeLength,
    solids,
    tana
  );
  const roadSurfaceY = makeRoadSurfaceSampler(road);

  const tunnelStart = tana ? tana.sectors.tunnelStart : 760;
  const tunnelEnd = tana ? tana.sectors.tunnelEnd : 825;
  const avenueEnd = tana ? tana.sectors.avenueEnd : 580;
  const lakeStart = tana ? tana.sectors.lakeStart : 1160;
  const lakeEnd = tana ? tana.sectors.lakeEnd : 1640;
  const blocksFrom = tana ? tana.sectors.blocksFrom : 1650;
  const climbStart = tana ? tana.sectors.climbStart : 450;
  const housesUntil = tana ? tana.sectors.housesUntil : 1650;
  const campusFrom = tana ? tana.sectors.campusFrom : 1650;

  const stopZs = tana ? Object.values(tana.stopZ) : line.stops.map((s) => s.distanceMeters);

  const brickMats = ['#c07a5a', '#b06a4e', '#cb8a66', '#a9674f', '#d09a76'].map(
    (hex) =>
      new THREE.MeshStandardMaterial({
        map: createBrickTexture(hex),
        roughness: 0.88
      })
  );
  const roofMat = new THREE.MeshStandardMaterial({
    map: createRoofTileTexture(),
    roughness: 0.84
  });
  const whiteWoodMat = new THREE.MeshStandardMaterial({ color: 0xfaf6f0, roughness: 0.62 });
  const windowGlowMat = glowMaterial(0xbae6fd, 0xffd166);
  const plots: THREE.Vector3[] = [];

  // --- DISTINCT BIOME SECTORS PER ROUTE (legacy fallback when !tana) ---
  if (!tana) {
    for (let z = 18; z < routeLength; z += 24) {
      const rX = road.getRoadX(z);
      const rY = road.getRoadY(z);
      const yaw = Math.atan2(road.getRoadSlopeX(z), 1);
      const seed = Math.floor(z * 1.43);

      if (line.id === 'ligne-119') {
        if (z < avenueEnd) {
          [-1, 1].forEach((side, sIdx) => {
            if (crossedBoundary(z, 24, 76)) {
              const arcade = createAnalakelyArcade(
                brickMats[(seed + sIdx) % brickMats.length],
                roofMat,
                windowGlowMat,
                seed + sIdx
              );
              arcade.position.set(rX + side * 14.5, rY, z);
              arcade.rotation.y = yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
              worldGroup.add(arcade);
            }
          });
        } else if (z < lakeStart - 100) {
          if (z < tunnelStart - 20 || z > tunnelEnd + 20) {
            [-1, 1].forEach((side, sIdx) => {
              if ((seed + sIdx) % 2 === 0) {
                const h = createTranoGasyHouse(
                  seed + sIdx,
                  brickMats,
                  roofMat,
                  whiteWoodMat,
                  windowGlowMat
                );
                h.position.set(rX + side * 15, rY + 2.5, z);
                h.rotation.y = yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
                worldGroup.add(h);
              }
            });
          }
        } else if (z >= blocksFrom) {
          [-1, 1].forEach((side, sIdx) => {
            if (crossedBoundary(z, 24, 56)) {
              const block = create67HaBlock(seed + sIdx, windowGlowMat);
              block.position.set(rX + side * 16.5, rY, z);
              block.rotation.y = yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
              worldGroup.add(block);
            }
          });
        }
      } else if (line.id === 'ligne-194') {
        if (z >= climbStart && z < housesUntil) {
          [-1, 1].forEach((side, sIdx) => {
            if ((seed + sIdx) % 2 === 0) {
              const house = createTranoGasyHouse(
                seed + sIdx * 7,
                brickMats,
                roofMat,
                whiteWoodMat,
                windowGlowMat
              );
              house.position.set(rX + side * (12.5 + (seed % 5)), rY + (side > 0 ? 1.5 : 0), z);
              house.rotation.y = yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
              worldGroup.add(house);
            }
          });
        } else if (z >= campusFrom) {
          if (crossedBoundary(z, 24, 72)) {
            const campus = create67HaBlock(seed + 2, windowGlowMat);
            campus.scale.set(1.2, 0.75, 1.2);
            campus.position.set(rX - 18, rY, z);
            campus.rotation.y = yaw + Math.PI / 2;
            worldGroup.add(campus);
          }
        }
      } else {
        // RN7 BIOMES
        if (z < 460 && (z < 180 || z > 340)) {
          if (crossedBoundary(z, 24, 48)) {
            const kiln = createBrickKiln();
            kiln.position.set(rX + 16.5, rY, z);
            kiln.rotation.y = yaw - Math.PI / 2;
            worldGroup.add(kiln);
            if (crossedBoundary(z, 24, 96)) {
              // Tournée vers la route, les roues plus haut que les bêtes si le talus monte
              const cart = createZebuCart();
              const [front, rear] = [15.5, 18].map((off) => makeGroundHeight(line, road)(z - 6.2, off));
              cart.position.set(road.getRoadX(z - 6.2) + 15.5, front, z - 6.2);
              cart.rotation.set(Math.atan2(rear - front, 2.5), yaw - Math.PI / 2, 0, 'YXZ');
              worldGroup.add(cart);
            }
          }
        } else if (z >= 480 && z < 1280) {
          for (let row = 0; row < 7; row++) plots.push(new THREE.Vector3(-21 - row * 13.5, 0, z));
          if (crossedBoundary(z, 24, 96)) {
            const house = createTranoGasyHouse(
              seed,
              brickMats,
              roofMat,
              whiteWoodMat,
              windowGlowMat
            );
            house.scale.setScalar(0.85);
            house.position.set(rX + 13.5, rY, z);
            house.rotation.y = yaw - Math.PI / 2;
            worldGroup.add(house);
          }
        } else if (z >= 1850) {
          if (crossedBoundary(z, 24, 48)) {
            [-1, 1].forEach((side, sIdx) => {
              const house = createTranoGasyHouse(
                seed + sIdx,
                brickMats,
                roofMat,
                whiteWoodMat,
                windowGlowMat
              );
              house.position.set(rX + side * 14, rY, z);
              house.rotation.y = yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
              worldGroup.add(house);
            });
          }
        }
      }

      // Roadside Trees per biome (non-tana routes)
      [-1, 1].forEach((side, sIdx) => {
        const nearStop = stopZs.some((sz) => Math.abs(sz - (z + 8)) < 17);
        if (nearStop) return;
        if (line.id === 'ligne-119' && z > tunnelStart - 20 && z < tunnelEnd + 20) return;
        if (line.id === 'kofmad-rn7' && z > 165 && z < 330) return;

        let tree: THREE.Group;
        if (line.id === 'kofmad-rn7' && z >= 1220 && z < 1850) {
          tree = createPineTree();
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
        tree.rotation.y = (tj - 0.6) * 1.4;
        worldGroup.add(tree);
        solids.push({ x: tree.position.x, z: tree.position.z, r: 0.25 });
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
        worldGroup.add(kmPost);
        solids.push({ x: rX - 7.6, z, r: 0.25 });
      }
    }
  }

  if (tana) {
    for (let z = tana.sectors.paddyStart + 40; z < tana.sectors.paddyEnd - 40; z += 24) {
      for (let off = 21; off < 110; off += 13.5) plots.push(new THREE.Vector3(off, 0, z), new THREE.Vector3(-off, 0, z));
    }
  }

  // Rizières en terrasses : parcelles de niveau qui suivent la route, bordées de diguettes
  if (plots.length) {
    const ground = makeTerrainSampler(line, road, tana?.sectors);
    const box = new THREE.BoxGeometry(1, 1, 1);
    const banks = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: 0x8a7a4c, roughness: 0.95 }), plots.length);
    const crops = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ map: createRicePaddyTexture(), roughness: 0.5 }), plots.length);
    const spot = new THREE.Object3D();
    // Repiquée, en herbe, à l'épiaison, mûre
    const ages = [0xa9c0b4, 0xb9d684, 0xd9dd82, 0xe8cf78].map((hex) => new THREE.Color(hex));
    plots.forEach((plot, i) => {
      spot.position.copy(ground(plot.z, plot.x));
      spot.position.y -= 0.6;
      spot.rotation.y = Math.atan2(road.getRoadSlopeX(plot.z), 1);
      spot.scale.set(13.4, 2.4, 23.9);
      spot.updateMatrix();
      banks.setMatrixAt(i, spot.matrix);
      spot.position.y += 0.02;
      spot.scale.set(12.4, 2.4, 22.9);
      spot.updateMatrix();
      crops.setMatrixAt(i, spot.matrix);
      crops.setColorAt(i, ages[Math.floor(Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 4)]);
    });
    banks.receiveShadow = crops.receiveShadow = true;
    worldGroup.add(banks, crops);
  }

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
    worldGroup.add(createIkopaRiverBridge(road));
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

  // --- BUS STOPS WITH ARTICULATED WAITING & ALIGHTING PASSENGERS ---
  const stopVisuals: StopVisual[] = [];
  line.stops.forEach((stop, sIdx) => {
    const sZ = tana?.stopZ[stop.id] ?? stop.distanceMeters;
    const sX = road.getRoadX(sZ);
    const sY = road.getRoadY(sZ);
    const yaw = Math.atan2(road.getRoadSlopeX(sZ), 1);

    // Baie d'arrêt peinte au sol, voie aller (-X) : inscription lisible en arrivant
    const zoneGeo = new THREE.PlaneGeometry(4.2, 18);
    const zoneMat = roadPaintMaterial(0xffffff, getStopBayTexture());
    const zoneMesh = new THREE.Mesh(zoneGeo, zoneMat);
    zoneMesh.rotation.order = 'YXZ';
    zoneMesh.rotation.y = yaw + Math.PI;
    zoneMesh.rotation.x = -Math.PI / 2;
    zoneMesh.position.set(sX - 3.6, sY + ROAD_PAINT_LIFT, sZ);
    zoneMesh.receiveShadow = true;
    worldGroup.add(zoneMesh);

    // Voie retour (+X)
    const returnZone = new THREE.Mesh(zoneGeo, zoneMat);
    returnZone.rotation.order = 'YXZ';
    returnZone.rotation.y = yaw;
    returnZone.rotation.x = -Math.PI / 2;
    returnZone.position.set(sX + 3.6, sY + ROAD_PAINT_LIFT, sZ);
    returnZone.receiveShadow = true;
    worldGroup.add(returnZone);

    const returnPole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.3, 8), whiteWoodMat);
    returnPole.position.set(sX + 7.6, sY + 1.65, sZ - 5.2);
    const returnSign = new THREE.Mesh(
      new THREE.BoxGeometry(1.3, 0.85, 0.14),
      new THREE.MeshStandardMaterial({ color: line.bannerHex })
    );
    returnSign.position.set(sX + 7.6, sY + 3.25, sZ - 5.2);
    returnSign.rotation.y = yaw;
    // (pas de poteau planté sur l'aire d'une gare routière)
    const postAt = (x: number, z: number) => {
      const free = !inTerminusFootprint(roadTermini(road), x, z);
      if (free) solids.push({ x, z, r: 0.1 });
      return free;
    };
    if (postAt(sX + 7.6, sZ - 5.2)) worldGroup.add(returnPole, returnSign);

    const shelter = new THREE.Group();
    shelter.position.set(sX - 7.8, sY, sZ);
    shelter.rotation.y = yaw;

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.3, 8), whiteWoodMat);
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
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.5, 6), whiteWoodMat);
      post.position.set(-1.3, 1.25, pz);
      shelter.add(post);
    });
    worldGroup.add(shelter);
    for (const [px, pz] of [[0.4, 5.2], [-1.3, -1.8], [-1.3, 1.8]]) {
      postAt(shelter.position.x + px * Math.cos(yaw) + pz * Math.sin(yaw), sZ - px * Math.sin(yaw) + pz * Math.cos(yaw));
    }

    // Passagers des deux sens, chacun sur son trottoir ; au bout de la ligne, du seul côté où l'on arrive
    const waitingFor = (dir: 1 | -1): Person[] => {
      if (dir === 1 ? sZ < 60 : sZ > routeLength - 60) return [];
      return Array.from({ length: stop.waitingCount }, (_, i) => {
        const z = sZ + dir * (i - 3.6);
        const off = -dir * (7.3 + (i % 2) * 0.6);
        const m = road.getRoadSlopeX(z);
        const len = Math.hypot(m, 1);
        const home = new THREE.Vector3(road.getRoadX(z) + off / len, 0, z - (m * off) / len);
        const p = newPerson(createArticulatedPerson(i + sIdx * 11 + (dir === 1 ? 0 : 5)), home, (dir * Math.PI) / 2);
        worldGroup.add(p.obj);
        return p;
      });
    };

    // Alighting passenger rigs
    const alightingRigs: ArticulatedPersonRig[] = [];
    for (let aIdx = 0; aIdx < 6; aIdx++) {
      const rig = createArticulatedPerson(aIdx + 20 + sIdx * 7, false);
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
      waiting: { 1: waitingFor(1), [-1]: waitingFor(-1) },
      alightingRigs,
      boardedThisLap: false,
      alightedThisLap: false,
      gpsCoords: stop.gpsCoords
    });
  });

  // Lavaka (nids-de-poule) : de vrais trous creusés dans la chaussée, groupés en
  // « sites » abîmés, surtout dans les traces de roues. Jamais près des arrêts,
  // des passages piétons ni (RN7) sur le pont de l'Ikopa.
  const avoidZ = [
    ...stopZs.flatMap((sz) => [sz, sz + 11.5]),
    ...crossingZs(routeLength)
  ];
  const lineSeed = [...line.id].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const isRural = line.id === 'kofmad-rn7';
  const holes = generateLineHoles({
    routeLength,
    density: line.potholeDensity,
    avoidZ,
    seed: lineSeed,
    worldAt: (z, lane) => ({ x: road.getRoadX(z) + lane, z }),
    surfaceY: roadSurfaceY,
    wetRatio: isRural ? 0.42 : 0.3,
    depthScale: isRural ? 1.2 : 1
  }).filter((h) => !(isRural && h.z > 170 && h.z < 360));
  const potholeField = new PotholeField(holes);
  worldGroup.add(buildPotholeMeshes(holes, roadSurfaceY, { cobble: isCobble }));
  patchRoadMaterial(roadMat, potholeField, {
    lineWear: { width: LINE_ROAD_HALF_WIDTH * 2, tile: 6.5 }
  });

  // Particle System — fumée diesel et poussière de latérite en sprites doux
  // qui gonflent et s'estompent ; pétales de jacaranda en petites lamelles.
  const MAX_PARTICLES = 90;
  const pGeo = new THREE.DodecahedronGeometry(0.18, 0);
  const petalMat = new THREE.MeshBasicMaterial({ color: 0xa78bfa, transparent: true, opacity: 0.8 });
  const puffTex = createPuffTexture();

  interface Particle {
    mesh: THREE.Object3D;
    vel: THREE.Vector3;
    life: number;
    maxLife: number;
    size: number;
    kind: 'smoke' | 'dust' | 'petal';
    sprite: THREE.SpriteMaterial | null;
  }
  const pool: Particle[] = [];
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const kind: Particle['kind'] = i < 40 ? 'smoke' : i < 65 ? 'dust' : 'petal';
    let m: THREE.Object3D;
    let sprite: THREE.SpriteMaterial | null = null;
    if (kind === 'petal') {
      m = new THREE.Mesh(pGeo, petalMat);
    } else {
      sprite = new THREE.SpriteMaterial({
        map: puffTex,
        color: kind === 'smoke' ? 0x34322f : 0xa86a44,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        rotation: Math.random() * Math.PI * 2
      });
      m = new THREE.Sprite(sprite);
    }
    m.visible = false;
    scene.add(m);
    pool.push({ mesh: m, vel: new THREE.Vector3(), life: 0, maxLife: 1, size: 1, kind, sprite });
  }
  const fadePuff = (p: Particle, baseOpacity: number) => {
    if (!p.sprite) return;
    const age = 1 - p.life / p.maxLife;
    p.sprite.opacity = baseOpacity * Math.min(1, age / 0.12) * Math.pow(Math.max(0, 1 - age), 1.3);
  };

  let emitAccum = 0;
  const particles: ParticleSystem = {
    update(dt, exhaustWorldPos, isThrottle, speedMs, isDusty, busWorldPos, hasJacarandas, dir) {
      emitAccum += dt;
      let shouldEmitSmoke = isThrottle && emitAccum > 0.055;
      if (shouldEmitSmoke) emitAccum = 0;

      for (const p of pool) {
        if (p.life > 0) {
          p.life -= dt;
          p.mesh.position.addScaledVector(p.vel, dt);
          if (p.kind === 'smoke') {
            p.size += dt * 1.7;
            p.mesh.scale.set(p.size, p.size, 1);
            fadePuff(p, 0.55);
          } else if (p.kind === 'dust') {
            p.size += dt * 2.4;
            p.mesh.scale.set(p.size, p.size, 1);
            fadePuff(p, 0.34);
          } else if (p.kind === 'petal') {
            p.vel.x += Math.sin(p.life * 5) * dt * 0.8;
            p.mesh.rotation.x += dt * 2.5;
            p.mesh.rotation.y += dt * 1.8;
          }
          if (p.life <= 0) p.mesh.visible = false;
        } else if (p.kind === 'smoke' && shouldEmitSmoke) {
          // Une bouffée à la fois : toutes ensemble, elles font un disque noir
          shouldEmitSmoke = false;
          p.life = 0.75 + Math.random() * 0.35;
          p.maxLife = p.life;
          p.size = 0.45;
          p.mesh.position.copy(exhaustWorldPos);
          p.mesh.scale.set(p.size, p.size, 1);
          fadePuff(p, 0.55);
          p.vel.set((Math.random() - 0.5) * 0.4, 0.8 + Math.random() * 0.4, -1.2 * dir);
          p.mesh.visible = true;
        } else if (p.kind === 'dust' && isDusty && speedMs > 2 && Math.random() < 0.25) {
          p.life = 0.6 + Math.random() * 0.3;
          p.maxLife = p.life;
          p.size = 1.1;
          p.mesh.position.set(
            busWorldPos.x + (Math.random() - 0.5) * 1.8,
            busWorldPos.y + 0.2,
            busWorldPos.z - 1.5 * dir
          );
          p.mesh.scale.set(p.size, p.size, 1);
          fadePuff(p, 0.34);
          p.vel.set((Math.random() - 0.5) * 1.6, 1.1 + Math.random() * 0.7, -speedMs * 0.2 * dir);
          p.mesh.visible = true;
        } else if (p.kind === 'petal' && hasJacarandas && Math.random() < 0.06) {
          p.life = 2.4 + Math.random() * 1.2;
          p.mesh.position.set(
            busWorldPos.x + (Math.random() - 0.5) * 26,
            busWorldPos.y + 6 + Math.random() * 4,
            busWorldPos.z + (8 + Math.random() * 24) * dir
          );
          p.mesh.scale.set(0.5, 0.15, 0.5);
          p.vel.set((Math.random() - 0.5) * 1.2, -1.4 - Math.random() * 0.6, -0.5 * dir);
          p.mesh.visible = true;
        }
      }
    }
  };

  return { stopVisuals, potholeField, roadSurfaceY, particles, solids };
}
