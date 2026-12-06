import * as THREE from 'three';
import { TaxibeLine } from '../data/madagascarData';
import {
  createAsphaltTexture,
  createBrickTexture,
  createLateriteTexture,
  createGrassTexture,
  createRicePaddyTexture,
  createRoofTileTexture
} from './proceduralTextures';
import { RoadQuery } from './vehiclePhysics';
import { ArticulatedPersonRig, createArticulatedPerson } from './malagasyCharacters';
import { type TanaSectors, lakePlacement, makeLakeBasin } from './tanaGeo';
import { terrainRelief } from './roadOverhaul';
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
  waitingRigs: ArticulatedPersonRig[];
  waitingHomePos: THREE.Vector3[];
  alightingRigs: ArticulatedPersonRig[];
  zoneMesh: THREE.Mesh;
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
    hasJacarandas: boolean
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
  isGolden: boolean,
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

  // Zebra pedestrian crosswalks near bus stops
  const stopZs = tana ? Object.values(tana.stopZ) : line.stops.map((s) => s.distanceMeters);
  const zebraGeo = new THREE.PlaneGeometry(0.55, 2.2);
  const zebraCount = stopZs.length * 9;
  if (zebraCount > 0) {
    const zebraMesh = new THREE.InstancedMesh(zebraGeo, roadPaintMaterial(0xdedad1), zebraCount);
    zebraMesh.receiveShadow = true;
    let zIdx = 0;
    for (const sz of stopZs) {
      const cwZ = sz + 11.5;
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
        new THREE.MeshBasicMaterial({ color: isGolden ? 0xffd166 : 0xf1f5f9 }),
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
      if (line.hasRicePaddies && off < -12 && h < -1.7) e = 0.04;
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
      new THREE.MeshBasicMaterial({ color: 0xfef9c3 })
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
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xc29b75, roughness: 0.85 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x451a12, roughness: 0.8 });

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

export function createRavinalaTree(): THREE.Group {
  const group = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4433, roughness: 0.9 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x2e8b57, roughness: 0.65 });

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
    new THREE.MeshStandardMaterial({ color: 0x452b1f, roughness: 0.9 })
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
  potholeField: PotholeField;
  roadSurfaceY: (x: number, z: number) => number;
  particles: ParticleSystem;
  clouds: THREE.Group;
} {
  const worldGroup = new THREE.Group();
  scene.add(worldGroup);

  const { roadMat, isCobble } = buildContinuousRoadAndTerrain(
    worldGroup,
    line,
    road,
    routeLength,
    isGolden,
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

  const brickMats = ['#b84a2c', '#9e331e', '#c85a32', '#a43c24', '#cd6b3b'].map(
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
  const windowGlowMat = new THREE.MeshBasicMaterial({
    color: isGolden ? 0xffd166 : 0xbae6fd
  });
  const ricePaddyMat = new THREE.MeshStandardMaterial({
    map: createRicePaddyTexture(),
    roughness: 0.55,
    metalness: 0.1
  });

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
            const kiln = new THREE.Mesh(
              new THREE.BoxGeometry(7.5, 4.2, 8.5),
              brickMats[seed % brickMats.length]
            );
            kiln.position.set(rX + 16, rY + 2.1, z);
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
              worldGroup.add(paddy);
            }
          }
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
        worldGroup.add(tree);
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
      }
    }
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

  // Drifting Clouds
  const clouds = new THREE.Group();
  const cloudMat = new THREE.MeshBasicMaterial({
    color: isGolden ? 0xfed7aa : 0xffffff,
    transparent: true,
    opacity: 0.72
  });
  const cloudCount = Math.max(18, Math.round((routeLength / 2400) * 18));
  for (let c = 0; c < cloudCount; c++) {
    const cg = new THREE.Group();
    for (let p = 0; p < 3; p++) {
      const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(10 + p * 3, 1), cloudMat);
      puff.position.set(p * 11 - 11, (p % 2) * 3, 0);
      puff.scale.set(1.8, 0.55, 1.1);
      cg.add(puff);
    }
    cg.position.set(((c * 73) % 360) - 180, 95 + (c % 4) * 14, (c / cloudCount) * routeLength);
    clouds.add(cg);
  }
  scene.add(clouds);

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
    if (!inTerminusFootprint(roadTermini(road), sX + 7.6, sZ - 5.2)) worldGroup.add(returnPole, returnSign);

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

    // Waiting passengers
    const waitingRigs: ArticulatedPersonRig[] = [];
    const waitingHomePos: THREE.Vector3[] = [];
    for (let pIdx = 0; pIdx < stop.waitingCount; pIdx++) {
      const rig = createArticulatedPerson(pIdx + sIdx * 11, false);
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
      waitingRigs,
      waitingHomePos,
      alightingRigs,
      zoneMesh,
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
    ...[0.22, 0.49, 0.76].map((r) => routeLength * r)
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
    update(dt, exhaustWorldPos, isThrottle, speedMs, isDusty, busWorldPos, hasJacarandas) {
      emitAccum += dt;
      const shouldEmitSmoke = isThrottle && emitAccum > 0.055;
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
          p.life = 0.75 + Math.random() * 0.35;
          p.maxLife = p.life;
          p.size = 0.45;
          p.mesh.position.copy(exhaustWorldPos);
          p.mesh.scale.set(p.size, p.size, 1);
          fadePuff(p, 0.55);
          p.vel.set((Math.random() - 0.5) * 0.4, 0.8 + Math.random() * 0.4, -1.2);
          p.mesh.visible = true;
        } else if (p.kind === 'dust' && isDusty && speedMs > 2 && Math.random() < 0.25) {
          p.life = 0.6 + Math.random() * 0.3;
          p.maxLife = p.life;
          p.size = 1.1;
          p.mesh.position.set(
            busWorldPos.x + (Math.random() - 0.5) * 1.8,
            busWorldPos.y + 0.2,
            busWorldPos.z - 1.5
          );
          p.mesh.scale.set(p.size, p.size, 1);
          fadePuff(p, 0.34);
          p.vel.set((Math.random() - 0.5) * 1.6, 1.1 + Math.random() * 0.7, -speedMs * 0.2);
          p.mesh.visible = true;
        } else if (p.kind === 'petal' && hasJacarandas && Math.random() < 0.06) {
          p.life = 2.4 + Math.random() * 1.2;
          p.mesh.position.set(
            busWorldPos.x + (Math.random() - 0.5) * 26,
            busWorldPos.y + 6 + Math.random() * 4,
            busWorldPos.z + 8 + Math.random() * 24
          );
          p.mesh.scale.set(0.5, 0.15, 0.5);
          p.vel.set((Math.random() - 0.5) * 1.2, -1.4 - Math.random() * 0.6, -0.5);
          p.mesh.visible = true;
        }
      }
    }
  };

  return { stopVisuals, potholeField, roadSurfaceY, particles, clouds };
}

/** Bouffée de fumée : disque doux irrégulier (alpha), teinté par le SpriteMaterial */
function createPuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const blob = (x: number, y: number, r: number, a: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.55, `rgba(255,255,255,${a * 0.45})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  };
  blob(64, 64, 60, 0.75);
  for (let i = 0; i < 9; i++) {
    const ang = (i / 9) * Math.PI * 2 + (i % 3) * 0.4;
    const d = 14 + (i % 4) * 5;
    blob(64 + Math.cos(ang) * d, 64 + Math.sin(ang) * d, 26 + (i % 3) * 6, 0.32);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
