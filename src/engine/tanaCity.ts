import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TAXIBE_LINES, type TaxibeLine } from '../data/madagascarData';
import { type RouteFrame, TANA_LANDMARKS, LAKE_D, LAKE_W, lakePlacement, makeLakeBasin } from './tanaGeo';
import { makeGroundHeight } from './roadOverhaul';
import { WORLD_Z0, WORLD_Z_AFTER, inTerminusFootprint, roadTermini } from './terminus';
import {
  createRovaPalace,
  createMahamasinaStadium
} from './malagasyWorld';
import type { Obstacle, SkylineHill } from './city/cityStreamer';

/**
 * tanaCity — Couche architecturale d'Antananarivo :
 * - Arcades coloniales d'Analakely (Avenue de l'Indépendance)
 * - Tunnel d'Ambohijatovo en pierre taillée
 * - Maisons traditionnelles en briques rouges à varangues en bois étagées sur collines
 * - Murs de soutènement en granit & escaliers publics des Hautes Terres
 * - Immeubles collectifs des 67 Ha, échoppes/gargotes, rues transversales & Rova
 */

interface LandmarkPlacement {
  x: number;
  y: number;
  z: number;
  side: number;
  yaw: number;
  cross: number;
}

const VIOLET_SHADES = [0x7c3aed, 0x8b5cf6, 0x9333ea, 0xa78bfa];
const PARASOL_COLORS = [0xe05a2b, 0xf4a236, 0x2e8b57, 0x2563eb, 0xec4899];

function buildLandmarkPlacer(frame: RouteFrame) {
  const road = frame.road;
  return (key: string, minOffset = 0): LandmarkPlacement => {
    const lm = TANA_LANDMARKS[key];
    const p = frame.projectGps(lm.lat, lm.lon);
    const off = Math.max(p.cross, minOffset) * (p.side >= 0 ? 1 : -1);
    const z = p.z;
    return {
      x: road.getRoadX(z) + off,
      y: road.getRoadY(z),
      z,
      side: p.side,
      cross: p.cross,
      yaw: Math.atan2(road.getRoadSlopeX(z), 1)
    };
  };
}

/** Site du Rova Manjakamiadana : sommet de la colline d'Analamanga qui domine la vallée */
export interface RovaSite {
  x: number;
  z: number;
  /** Altitude monde du sommet (le palais s'y pose) */
  top: number;
  /** Colline d'Analamanga (rendue avec les collines-skyline, couverte de maisons) */
  hill: SkylineHill;
}

const rovaSites = new WeakMap<RouteFrame, RovaSite>();

/**
 * Un seul site pour la colline, le palais, l'emprise des monuments et le tapis urbain.
 * Le vrai Rova est à ~1 km de la 119 : rapproché (330 → 420 m) pour rester dans la distance
 * de vue, repoussé tant que la colline touche la route (marge 50 m). Seul le dôme émerge du
 * relief (vers 75 % du rayon : pentes douces, couvertes de maisons), 45 m au-dessus du sol
 * moyen alentour.
 */
export function tanaRovaSite(frame: RouteFrame): RovaSite {
  const cached = rovaSites.get(frame);
  if (cached) return cached;
  const road = frame.road;
  const rv = buildLandmarkPlacer(frame)('rova', 135);
  const z = Math.min(frame.totalLength - 120, Math.max(180, rv.z));
  const side = frame.lineId === 'ligne-119' ? -1 : rv.side >= 0 ? 1 : -1;
  const sx = 260;
  const sz = 230;
  const sy = 130;
  const rot = 0.45;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const m = road.getRoadSlopeX(z);
  const len = Math.hypot(m, 1);
  const at = (lat: number) => ({ x: road.getRoadX(z) + (side * lat) / len, z: z - (m * side * lat) / len });
  const clear = (p: { x: number; z: number }) => {
    for (let q = p.z - 420; q <= p.z + 420; q += 12) {
      const dx = road.getRoadX(q) - p.x;
      const dz = q - p.z;
      const lx = (c * dx - s * dz) / (sx * 0.85 + 50);
      const lz = (s * dx + c * dz) / (sz * 0.85 + 50);
      if (lx * lx + lz * lz < 1) return false;
    }
    return true;
  };
  let lat = Math.min(420, Math.max(330, rv.cross));
  while (lat < 560 && !clear(at(lat))) lat += 20;
  const off = side * lat;
  const { x, z: wz } = at(lat);
  const line = TAXIBE_LINES.find((l) => l.id === frame.lineId);
  // Sol moyen sous le dôme émergé (ρ < 0,75)
  let base = road.getRoadY(z);
  if (line) {
    const ground = makeGroundHeight(line, road, frame.sectors);
    let sum = 0;
    let n = 0;
    for (let dz = -0.75 * sz; dz <= 0.75 * sz; dz += 25) {
      for (let da = -0.75 * sx; da <= 0.75 * sx; da += 25) {
        if ((da / sx) ** 2 + (dz / sz) ** 2 > 0.5625) continue;
        sum += ground(z + dz, off + da);
        n++;
      }
    }
    if (n) base = sum / n;
  }
  const top = base + 45;
  const site: RovaSite = { x, z: wz, top, hill: { x, y: top - sy, z: wz, sx, sy, sz, rot } };
  rovaSites.set(frame, site);
  return site;
}

/**
 * Point au sol du parvis (9,9 → 11,7 → 13,5 m, même formule que cityStreamer.buildGrounds)
 * au décalage latéral off du côté side : étals et arbres d'alignement y sont posés.
 */
function makeForecourtSpot(line: TaxibeLine, frame: RouteFrame) {
  const road = frame.road;
  const ground = makeGroundHeight(line, road, frame.sectors);
  return (z: number, side: number, off = 11.6) => {
    const m = road.getRoadSlopeX(z);
    const len = Math.hypot(m, 1);
    const yIn = Math.max(road.getRoadY(z) + 0.16, ground(z, side * 9.9) + 0.03);
    const yOut = ground(z, side * 13.5) + 0.03;
    const yMid = Math.max((yIn + yOut) / 2, ground(z, side * 11.7) + 0.03);
    const y = off <= 11.7 ? yIn + ((yMid - yIn) * (off - 9.9)) / 1.8 : yMid + ((yOut - yMid) * (off - 11.7)) / 1.8;
    return { x: road.getRoadX(z) + (side * off) / len, y, z: z - (m * side * off) / len };
  };
}

/** Mur à arcades (façade extrudée avec arches réelles) */
function createArchedFacade(
  width: number,
  height: number,
  archCount: number,
  archRadius: number,
  mat: THREE.Material
): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, 0);
  shape.lineTo(width / 2, 0);
  shape.lineTo(width / 2, height);
  shape.lineTo(-width / 2, height);
  shape.closePath();

  const step = width / (archCount + 1);
  for (let a = 1; a <= archCount; a++) {
    const ax = -width / 2 + a * step;
    const hole = new THREE.Path();
    hole.moveTo(ax - archRadius, 0);
    hole.lineTo(ax - archRadius, archRadius * 1.15);
    hole.absarc(ax, archRadius * 1.15, archRadius, Math.PI, 0, true);
    hole.lineTo(ax + archRadius, 0);
    hole.closePath();
    shape.holes.push(hole);
  }

  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.55, bevelEnabled: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return mesh;
}

/** Bloc complet des Arcades de l'Avenue de l'Indépendance (Analakely) */
/** Bloc complet des Arcades de l'Avenue de l'Indépendance (Analakely) */
function createAnalakelyArcadeBlock(length: number, isGolden: boolean): THREE.Group {
  const g = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xeadbc8, roughness: 0.84 });
  const ochreTrim = new THREE.MeshStandardMaterial({ color: 0xc86d44, roughness: 0.78 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x8b3a2b, roughness: 0.82 });
  const interiorMat = new THREE.MeshStandardMaterial({ color: 0x29211d, roughness: 0.92 });
  const winMat = new THREE.MeshBasicMaterial({ color: isGolden ? 0xfcd34d : 0xdbeafe });

  const archCount = Math.max(4, Math.floor(length / 4.2));
  const facade = createArchedFacade(length, 4.3, archCount, 1.35, wallMat);
  facade.rotation.y = Math.PI / 2;
  g.add(facade);

  // Galerie intérieure sombre sous les arcades (retraitée derrière les murs d'extrémité)
  const gallery = new THREE.Mesh(new THREE.BoxGeometry(4.4, 4.1, length - 1.2), interiorMat);
  gallery.position.set(2.6, 2.05, 0);
  g.add(gallery);

  // Murs pignons latéraux fermant les deux extrémités de la galerie
  [-1, 1].forEach((endSign) => {
    const endWall = new THREE.Mesh(new THREE.BoxGeometry(5.2, 4.3, 0.6), wallMat);
    endWall.position.set(2.6, 2.15, endSign * (length * 0.5 - 0.3));
    g.add(endWall);
  });

  // Étage supérieur avec fenêtres à volets et corniche ocre
  const upper = new THREE.Mesh(new THREE.BoxGeometry(5.4, 4.4, length), wallMat);
  upper.position.set(2.6, 6.4, 0);
  upper.castShadow = true;
  g.add(upper);

  const belt = new THREE.Mesh(new THREE.BoxGeometry(5.7, 0.32, length + 0.3), ochreTrim);
  belt.position.set(2.55, 4.3, 0);
  g.add(belt);

  const cornice = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.38, length + 0.5), ochreTrim);
  cornice.position.set(2.5, 8.65, 0);
  g.add(cornice);

  // Toit en tuiles à 4 pans aligné avec le bâtiment (rotation intégrée avant scale)
  const roofGeo = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4);
  roofGeo.rotateY(Math.PI / 4);
  const roof = new THREE.Mesh(roofGeo, roofMat);
  roof.scale.set(5.9, 2.3, length + 0.5);
  roof.position.set(2.6, 9.95, 0);
  roof.castShadow = true;
  g.add(roof);

  // Fenêtres alignées au-dessus des arches
  const step = length / (archCount + 1);
  for (let a = 1; a <= archCount; a++) {
    const wz = -length / 2 + a * step;
    const shutter = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.65, 1.45), ochreTrim);
    shutter.position.set(-0.12, 6.45, wz);
    g.add(shutter);

    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.3), winMat);
    win.rotation.y = -Math.PI / 2;
    win.position.set(-0.22, 6.45, wz);
    g.add(win);
  }

  return g;
}
/** Tunnel d'Ambohijatovo en pierre taillée (dégagé pour caméra chase & cockpit) */
function createTunnelAmbohijatovo(
  road: RouteFrame['road'],
  startZ: number,
  endZ: number
): THREE.Group {
  const g = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x6b645c, roughness: 0.92 });
  const darkVaultMat = new THREE.MeshStandardMaterial({
    color: 0x2b2825,
    roughness: 0.95,
    side: THREE.DoubleSide
  });
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x655d54, roughness: 0.95 });
  const capTopMat = new THREE.MeshStandardMaterial({ color: 0x6f7a45, roughness: 0.97 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffb74d });

  const step = 12;
  for (let z = startZ; z < endZ; z += step) {
    const segLen = Math.min(step, endZ - z) + 0.6;
    const midZ = z + segLen * 0.5;
    const cx = road.getRoadX(midZ);
    const cy = road.getRoadY(midZ);
    const yaw = Math.atan2(road.getRoadSlopeX(midZ), 1);

    const segGroup = new THREE.Group();
    segGroup.position.set(cx, cy, midZ);
    segGroup.rotation.y = yaw;

    // Piédroits latéraux hors chaussée (x = ±8.2m)
    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(1.6, 6.4, segLen), stoneMat);
    leftWall.position.set(8.2, 3.2, 0);
    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(1.6, 6.4, segLen), stoneMat);
    rightWall.position.set(-8.2, 3.2, 0);

    // Voûte haute (y = 6.6m) pour ne jamais bloquer la caméra chase
    const vault = new THREE.Mesh(
      new THREE.CylinderGeometry(8.4, 8.4, segLen, 16, 1, true, 0, Math.PI),
      darkVaultMat
    );
    vault.rotation.z = Math.PI / 2;
    vault.rotation.y = Math.PI / 2;
    vault.position.set(0, 5.4, 0);

    // Tête maçonnée au-dessus de la voûte (affleure le sommet de la colline, cf. tunnelHillHeight)
    const hillCap = new THREE.Mesh(new THREE.BoxGeometry(34, 6.5, segLen + 1), [stoneMat, stoneMat, capTopMat, hillMat, hillMat, hillMat]);
    hillCap.position.set(0, 12.2, 0);

    // Éclairage tunnel tous les 24 m
    if (Math.floor((z - startZ) / step) % 2 === 0) {
      const lightStrip = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.18, 2.2), lampMat);
      lightStrip.position.set(0, 8.2, 0);
      segGroup.add(lightStrip);
    }

    segGroup.add(leftWall, rightWall, vault, hillCap);
    g.add(segGroup);
  }

  // Portails maçonnés d'entrée et de sortie
  [startZ, endZ].forEach((pz) => {
    const portal = new THREE.Group();
    portal.position.set(road.getRoadX(pz), road.getRoadY(pz), pz);
    portal.rotation.y = Math.atan2(road.getRoadSlopeX(pz), 1);

    const lintel = new THREE.Mesh(new THREE.BoxGeometry(19.5, 2.8, 1.8), stoneMat);
    lintel.position.set(0, 8.8, 0);
    portal.add(lintel);
    // Piliers : relient le piédroit au talus maçonné de la tranchée
    [-1, 1].forEach((s) => {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(3.4, 10.4, 1.9), stoneMat);
      pier.position.set(s * 10.6, 5.0, 0);
      portal.add(pier);
    });
    g.add(portal);
  });

  return g;
}

/** Gare Soarano — façade coloniale crème, horloge centrale, toit mansardé */
function createGareSoarano(isGolden: boolean): THREE.Group {
  const g = new THREE.Group();
  const creamMat = new THREE.MeshStandardMaterial({ color: 0xe7dcc8, roughness: 0.82 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xfaf6f0, roughness: 0.65 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x7a2e22, roughness: 0.8 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x261c18, roughness: 0.9 });
  const windowMat = new THREE.MeshBasicMaterial({
    color: isGolden ? 0xffd166 : 0xbae6fd
  });

  const base = new THREE.Mesh(new THREE.BoxGeometry(30, 4.2, 13), creamMat);
  base.position.y = 2.1;
  g.add(base);

  const arcade = createArchedFacade(29, 4.0, 5, 1.45, creamMat);
  arcade.position.set(0, 0.05, 6.45);
  g.add(arcade);

  const gallery = new THREE.Mesh(new THREE.BoxGeometry(27, 3.4, 8), darkMat);
  gallery.position.set(0, 2.1, 1.5);
  g.add(gallery);

  const upper = new THREE.Mesh(new THREE.BoxGeometry(30, 4.4, 12.6), creamMat);
  upper.position.y = 6.5;
  upper.castShadow = true;
  g.add(upper);

  for (let wi = -3; wi <= 3; wi++) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.7, 0.16), trimMat);
    frame.position.set(wi * 3.9, 6.6, 6.35);
    g.add(frame);
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.35), windowMat);
    win.position.set(wi * 3.9, 6.6, 6.46);
    g.add(win);
  }

  const cornice = new THREE.Mesh(new THREE.BoxGeometry(30.8, 0.34, 13.6), trimMat);
  cornice.position.y = 8.85;
  g.add(cornice);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(19.5, 4.4, 4), roofMat);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(1.06, 1, 0.5);
  roof.position.y = 11.2;
  roof.castShadow = true;
  g.add(roof);

  const tower = new THREE.Mesh(new THREE.BoxGeometry(4.4, 13.5, 4.4), creamMat);
  tower.position.set(0, 6.75, -3.4);
  tower.castShadow = true;
  g.add(tower);

  const clockFace = new THREE.Mesh(
    new THREE.CircleGeometry(1.35, 20),
    new THREE.MeshBasicMaterial({ color: 0xfaf6f0 })
  );
  clockFace.position.set(0, 11.4, -1.15);
  g.add(clockFace);

  const spire = new THREE.Mesh(new THREE.ConeGeometry(3.1, 3.6, 4), roofMat);
  spire.rotation.y = Math.PI / 4;
  spire.position.set(0, 15.2, -3.4);
  g.add(spire);

  return g;
}

/** Hôtel Carlton — tour de brique ocre à étages */
function createCarlton(isGolden: boolean): THREE.Group {
  const g = new THREE.Group();
  const brickMat = new THREE.MeshStandardMaterial({ color: 0xb84a2c, roughness: 0.8 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xfaf6f0, roughness: 0.6 });
  const windowMat = new THREE.MeshBasicMaterial({
    color: isGolden ? 0xffd166 : 0xbae6fd
  });

  const tower = new THREE.Mesh(new THREE.BoxGeometry(22, 30, 13), brickMat);
  tower.position.y = 15;
  tower.castShadow = true;
  g.add(tower);

  const wing = new THREE.Mesh(new THREE.BoxGeometry(13, 19, 11), brickMat);
  wing.position.set(-15, 9.5, 1);
  wing.castShadow = true;
  g.add(wing);

  for (let f = 1; f <= 6; f++) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(22.5, 1.9, 13.4), trimMat);
    band.position.y = f * 4.4;
    g.add(band);
    for (let wi = -3; wi <= 3; wi++) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.6), windowMat);
      win.position.set(wi * 2.9, f * 4.4 + 2.6, 6.56);
      g.add(win);
    }
  }

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(11, 0.7, 5.5), trimMat);
  canopy.position.set(2, 4.6, 8.6);
  g.add(canopy);

  const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(23.2, 0.9, 14.2), trimMat);
  roofSlab.position.y = 30.4;
  g.add(roofSlab);

  const roofBox = new THREE.Mesh(new THREE.BoxGeometry(6, 2.2, 4), trimMat);
  roofBox.position.set(-4, 31.8, -2);
  g.add(roofBox);

  return g;
}

/** Cathédrale Andohalo — nef crème, clochers jumeaux, rosace */
function createCathedraleAndohalo(isGolden: boolean): THREE.Group {
  const g = new THREE.Group();
  const creamMat = new THREE.MeshStandardMaterial({ color: 0xe9e2d2, roughness: 0.8 });
  const slateMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.75 });
  const glassMat = new THREE.MeshBasicMaterial({
    color: isGolden ? 0x8b5cf6 : 0x1e3a8a
  });

  const nave = new THREE.Mesh(new THREE.BoxGeometry(16, 11, 30), creamMat);
  nave.position.y = 5.5;
  nave.castShadow = true;
  g.add(nave);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(10.4, 5.6, 4), slateMat);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(0.84, 1, 1.9);
  roof.position.y = 13.7;
  roof.castShadow = true;
  g.add(roof);

  [-6.2, 6.2].forEach((tx) => {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(4.2, 16, 4.2), creamMat);
    tower.position.set(tx, 8, 13.4);
    tower.castShadow = true;
    g.add(tower);

    const spire = new THREE.Mesh(new THREE.ConeGeometry(2.7, 6.4, 4), slateMat);
    spire.rotation.y = Math.PI / 4;
    spire.position.set(tx, 19.2, 13.4);
    g.add(spire);
  });

  const rose = new THREE.Mesh(new THREE.CircleGeometry(1.7, 18), glassMat);
  rose.position.set(0, 8.6, 15.06);
  g.add(rose);

  [-3.2, 0, 3.2].forEach((dx) => {
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.9, 3.4, 0.3), slateMat);
    door.position.set(dx, 1.7, 15.05);
    g.add(door);
  });

  return g;
}

/** Pavillons du marché d'Analakely — kiosques à toits pagode + parasols */
function createPavillonsAnalakely(): {
  group: THREE.Group;
  parasols: THREE.Matrix4[];
  parasolColors: THREE.Color[];
} {
  const group = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 0.85 });
  const slabMat = new THREE.MeshStandardMaterial({ color: 0x9a8b78, roughness: 0.92 });
  const parasolMats: THREE.Matrix4[] = [];
  const parasolColors: THREE.Color[] = [];
  const dummy = new THREE.Object3D();

  for (let p = 0; p < 3; p++) {
    const pav = new THREE.Group();
    const slab = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 5.6, 0.5, 10), slabMat);
    slab.position.y = 0.25;
    pav.add(slab);

    [
      [-2.4, -2.4],
      [2.4, -2.4],
      [-2.4, 2.4],
      [2.4, 2.4]
    ].forEach(([px, pz]) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 3.6, 6), postMat);
      post.position.set(px, 2.05, pz);
      pav.add(post);
    });

    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(6.0, 2.8, 8),
      new THREE.MeshStandardMaterial({
        color: PARASOL_COLORS[p % PARASOL_COLORS.length],
        roughness: 0.7
      })
    );
    roof.position.y = 5.0;
    roof.castShadow = true;
    pav.add(roof);

    pav.position.z = (p - 1) * 15;
    group.add(pav);

    for (let u = 0; u < 6; u++) {
      const ang = (u / 6) * Math.PI * 2 + p;
      dummy.position.set(Math.cos(ang) * 9.5, 2.1, (p - 1) * 15 + Math.sin(ang) * 7.5);
      dummy.rotation.y = u;
      dummy.updateMatrix();
      parasolMats.push(dummy.matrix.clone());
      parasolColors.push(new THREE.Color(PARASOL_COLORS[(u + p + 2) % PARASOL_COLORS.length]));
    }
  }

  return { group, parasols: parasolMats, parasolColors };
}

/** Géométries fusionnées pour jacarandas instanciés */
function buildJacarandaTemplates(): {
  trunk: THREE.BufferGeometry;
  crown: THREE.BufferGeometry;
} {
  const trunk = new THREE.CylinderGeometry(0.22, 0.42, 4.2, 7);
  trunk.translate(0, 2.1, 0);

  const puffs: [number, number, number, number][] = [
    [0, 5.4, 0, 2.6],
    [1.4, 4.8, 0.9, 2.0],
    [-1.35, 5.0, -0.8, 2.05],
    [0.45, 6.1, -0.85, 1.8],
    [-0.6, 5.7, 1.05, 1.7]
  ];
  const parts = puffs.map(([px, py, pz, r]) => {
    const g = new THREE.IcosahedronGeometry(r, 1);
    g.scale(1.2, 0.75, 1.2);
    g.translate(px, py, pz);
    return g;
  });
  const crown = mergeGeometries(parts);
  return { trunk, crown: crown ?? parts[0] };
}

/**
 * Échoppes et gargotes de bord de trottoir. Les maisons (briques, varangues, boutiques,
 * immeubles des 67 Ha) sont désormais générées en flux par city/cityStreamer.
 */
function buildTanaUrbanFabric(
  group: THREE.Group,
  line: TaxibeLine,
  frame: RouteFrame
): void {
  const road = frame.road;
  const S = frame.sectors;
  const nearStop = (z: number) =>
    Object.values(frame.stopZ).some((sz) => Math.abs(sz - z) < 17);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // Échoppes & gargotes colorées au bord des trottoirs (vie de rue de Tana)
  const spot = makeForecourtSpot(line, frame);
  const crossings = tanaCrossStreets(line, frame);
  const stallSpots: { x: number; y: number; z: number; yaw: number }[] = [];
  for (let z = 75; z < frame.totalLength - 60; z += 42) {
    if (nearStop(z)) continue;
    if (line.id === 'ligne-119' && z > S.tunnelStart - 92 && z < S.tunnelEnd + 92) continue;
    const side = Math.floor(z / 42) % 2 === 0 ? 1 : -1;
    if (crossings.some((c) => c.side === side && Math.abs(c.z - z) < 6)) continue;
    const p = spot(z, side);
    stallSpots.push({ x: p.x, y: p.y - 0.04, z: p.z, yaw: Math.atan2(road.getRoadSlopeX(z), 1) });
  }
  if (stallSpots.length > 0) {
    const boothMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(2.1, 2.2, 3.2),
      new THREE.MeshStandardMaterial({ roughness: 0.85 }),
      stallSpots.length
    );
    const awningMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(2.8, 0.14, 3.6),
      new THREE.MeshStandardMaterial({ roughness: 0.72 }),
      stallSpots.length
    );
    const boothColors = [0xd97706, 0x2563eb, 0x059669, 0xdc2626, 0x7c3aed];
    stallSpots.forEach((st, i) => {
      dummy.position.set(st.x, st.y + 1.1, st.z);
      dummy.rotation.set(0, st.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      boothMesh.setMatrixAt(i, dummy.matrix);
      boothMesh.setColorAt(i, color.setHex(0x8c6239));

      dummy.position.set(st.x, st.y + 2.35, st.z);
      dummy.updateMatrix();
      awningMesh.setMatrixAt(i, dummy.matrix);
      awningMesh.setColorAt(i, color.setHex(boothColors[i % boothColors.length]));
    });
    boothMesh.instanceMatrix.needsUpdate = true;
    awningMesh.instanceMatrix.needsUpdate = true;
    if (boothMesh.instanceColor) boothMesh.instanceColor.needsUpdate = true;
    if (awningMesh.instanceColor) awningMesh.instanceColor.needsUpdate = true;
    group.add(boothMesh, awningMesh);
  }
}

/** Collines-skyline (ellipsoïdes) : partagées avec la ville en flux pour n'y enterrer aucune maison */
export function tanaSkylineHills(frame: RouteFrame): SkylineHill[] {
  const road = frame.road;
  const lake = lakePlacement(frame.sectors, road);
  const L = frame.totalLength;
  const termini = roadTermini(road);
  const hillClear = (x: number, z: number, sx: number, sz: number, rot: number) => {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    for (let q = Math.max(WORLD_Z0, z - 480); q <= Math.min(L + WORLD_Z_AFTER, z + 480); q += 12) {
      const wx = road.getRoadX(q) - x;
      const wz = q - z;
      const dx = (c * wx - s * wz) / (sx + 70);
      const dz = (s * wx + c * wz) / (sz + 70);
      if (dx * dx + dz * dz < 1) return false;
    }
    return true;
  };
  const out: SkylineHill[] = [];
  for (let i = 0; i < 130; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const z = (((i * 977) % 1000) / 1000) * frame.totalLength;
    const sx = 65 + ((i * 131) % 90);
    const sy = 18 + ((i * 197) % 34);
    const sz = 65 + ((i * 83) % 90);
    // Collines qui encadrent la vallée d'Antananarivo, repoussées tant que leur emprise
    // (élargie de 70 m) touche la route : elles restent un décor lointain
    const rot = (i % 7) * 0.4;
    let lat = 135 + ((i * 53) % 240);
    let x = road.getRoadX(z) + side * lat;
    let tries = 0;
    while (tries < 14 && !hillClear(x, z, sx, sz, rot)) {
      lat += 30;
      x = road.getRoadX(z) + side * lat;
      tries++;
    }
    if (tries >= 14) continue;
    const y = road.getRoadY(z) - 3 - sy * 0.16 + sy * 0.5;
    if (lake && Math.hypot(x - lake.x, z - lake.z) < 190 + Math.max(sx, sz) * 0.8) continue;
    if (inTerminusFootprint(termini, x, z, Math.max(sx, sz) + 40)) continue;
    out.push({ x, y, z, sx, sy, sz, rot });
  }
  out.push(tanaRovaSite(frame).hill);
  return out;
}

/**
 * Ruelles transversales (côté, z) : les carrefours historiques + des venelles régulières
 * qui grimpent dans les quartiers, hors tunnel, lac et arrêts.
 */
export function tanaCrossStreets(line: TaxibeLine, frame: RouteFrame): { z: number; side: number }[] {
  const S = frame.sectors;
  const L = frame.totalLength;
  const nearStop = (z: number) => Object.values(frame.stopZ).some((sz) => Math.abs(sz - z) < 26);
  const basin = makeLakeBasin(S, frame.road);
  // La ruelle monte jusqu'à 72 m : elle ne doit pas plonger dans la cuvette du lac
  const inLake = (z: number, side: number) => {
    if (!S.lakeOff || side !== S.lakeSide) return false;
    const m = frame.road.getRoadSlopeX(z);
    const len = Math.hypot(m, 1);
    return [12, 30, 50, 72].some((o) => basin(frame.road.getRoadX(z) + (side * o) / len, z - (m * side * o) / len) > 0);
  };
  const bad = (z: number, side: number) =>
    z <= 30 ||
    z >= L - 30 ||
    nearStop(z) ||
    (line.id === 'ligne-119' && z > S.tunnelStart - 95 && z < S.tunnelEnd + 95) ||
    inLake(z, side) ||
    (line.id === 'ligne-194' && side === 1 && Math.abs(z - S.stadiumZ) < 85);
  const base =
    line.id === 'ligne-119'
      ? [S.blocksFrom - 60, S.blocksFrom + 160, S.lakeStart - 140, S.lakeEnd - 120, S.lakeEnd + 120, S.lakeEnd + 420]
      : [S.stadiumZ + 95, S.climbStart + 180, S.housesUntil - 160, S.campusFrom + 120];
  const out: { z: number; side: number }[] = [];
  const free = (z: number, side: number) => !bad(z, side) && !out.some((c) => c.side === side && Math.abs(c.z - z) < 110);
  base.forEach((cz, idx) => {
    const side = idx % 2 === 0 ? 1 : -1;
    if (free(cz, side)) out.push({ z: cz, side });
  });
  let k = 0;
  for (let z = 140; z < L - 60; z += 170 + ((k * 7919) % 160)) {
    const side = k % 2 === 0 ? -1 : 1;
    k++;
    if (free(z, side)) out.push({ z, side });
  }
  return out;
}

/** Emprises des monuments (monde) : aucune maison ne s'y pose */
export function tanaLandmarkObstacles(line: TaxibeLine, frame: RouteFrame): Obstacle[] {
  const place = buildLandmarkPlacer(frame);
  const out: Obstacle[] = [];
  const add = (key: string, minOffset: number, r: number) => {
    const p = place(key, minOffset);
    out.push({ x: p.x, z: p.z, r });
  };
  if (line.id === 'ligne-119') {
    add('gareSoarano', 24, 24);
    add('pavillonsAnalakely', 26, 34);
    add('carlton', 30, 26);
  }
  if (line.id === 'ligne-194') {
    add('stadeMahamasina', 46, 58);
    add('cathedraleAndohalo', 26, 24);
  }
  const rova = tanaRovaSite(frame);
  out.push({ x: rova.x, z: rova.z, r: 46 });
  return out;
}

/**
 * Construit toute la couche urbaine géoréférencée d'Antananarivo
 * et l'ajoute à la scène.
 */
export function buildTanaCity(
  scene: THREE.Scene,
  line: TaxibeLine,
  frame: RouteFrame,
  isGolden: boolean
): THREE.Group {
  const group = new THREE.Group();
  scene.add(group);
  const road = frame.road;
  const place = buildLandmarkPlacer(frame);
  const S = frame.sectors;

  // ---------- 1. Plaine de base ----------
  let minRoadY = Infinity;
  for (let z = 0; z <= frame.totalLength; z += 40) minRoadY = Math.min(minRoadY, road.getRoadY(z));
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(3600, frame.totalLength + 1800),
    new THREE.MeshStandardMaterial({ color: 0x5b6a3a, roughness: 0.97 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(road.getRoadX(frame.totalLength * 0.5), minRoadY - 26, frame.totalLength * 0.5);
  group.add(ground);

  // ---------- 2. Tissu urbain tananarivien dense (briques rouges, murs en pierre, 67 Ha) ----------
  buildTanaUrbanFabric(group, line, frame);

  // ---------- 3. Collines-skyline (Tana la ville aux Mille Collines) ----------
  // Leurs pentes sont couvertes de maisons par city/hillTown (posées sur la surface exacte)
  {
    const hillCenters = tanaSkylineHills(frame);
    const hillMesh = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 2),
      new THREE.MeshStandardMaterial({ roughness: 0.94 }),
      hillCenters.length
    );
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    // Collines des Hautes Terres : herbe rase et brousse, quelques flancs de latérite
    const hillPalette = [0x5d7438, 0x6b7a3c, 0x55703a, 0x7d6a44];
    hillCenters.forEach((h, i) => {
      dummy.position.set(h.x, h.y, h.z);
      dummy.scale.set(h.sx, h.sy, h.sz);
      dummy.rotation.set(0, h.rot, 0);
      dummy.updateMatrix();
      hillMesh.setMatrixAt(i, dummy.matrix);
      hillMesh.setColorAt(i, color.setHex(hillPalette[i % hillPalette.length]));
    });
    hillMesh.instanceMatrix.needsUpdate = true;
    if (hillMesh.instanceColor) hillMesh.instanceColor.needsUpdate = true;
    hillMesh.computeBoundingSphere();
    group.add(hillMesh);
  }

  // ---------- 4. Jacarandas instanciés ----------
  const treeSpots: { x: number; y: number; z: number; s: number }[] = [];
  const pushTree = (x: number, y: number, z: number, s = 1) => {
    if (treeSpots.length < 240) treeSpots.push({ x, y, z, s });
  };
  const nearStop = (z: number) =>
    Object.values(frame.stopZ).some((sz) => Math.abs(sz - z) < 20);

  const curbSpot = makeForecourtSpot(line, frame);
  const curbCross = tanaCrossStreets(line, frame);
  const curbTree = (z: number, side: number, s: number) => {
    if (nearStop(z)) return;
    if (line.id === 'ligne-119' && z > S.tunnelStart - 92 && z < S.tunnelEnd + 92) return;
    if (curbCross.some((c) => c.side === side && Math.abs(c.z - z) < 5)) return;
    const p = curbSpot(z, side);
    pushTree(p.x, p.y - 0.05, p.z, s);
  };
  if (line.id === 'ligne-119') {
    // Arbres d'alignement : avant le lac (Ampefiloha → Anosy) et après (Ambohijatovo → Ankatso)
    for (let z = S.blocksFrom + 40; z < S.lakeZ - 150; z += 44) curbTree(z, Math.floor(z / 44) % 2 === 0 ? 1 : -1, 1.05);
    for (let z = S.lakeZ + 170; z < frame.totalLength - 60; z += 46) curbTree(z + 12, -1, 0.95);
  } else if (line.id === 'ligne-194') {
    for (let z = S.campusFrom; z < frame.totalLength - 60; z += 48) curbTree(z, -1, 1.0);
  }

  // ---------- 5. LAC ANOSY EN FORME DE CŒUR (dans sa cuvette : tanaGeo.makeLakeBasin) ----------
  const LK = line.hasLakeAnosy ? lakePlacement(S, road) : null;
  if (LK) {
    const floorY = LK.floorY;
    const waterY = floorY + 0.12;
    const lakeRot = LK.yaw;
    const lakeW = LAKE_W;
    const lakeD = LAKE_D;
    const placeLocal = (m: THREE.Object3D, y: number) => {
      m.scale.set(lakeW, 1, lakeD);
      m.rotation.y = lakeRot;
      m.position.set(LK.x, y, LK.z);
      group.add(m);
    };

    const heart = new THREE.Shape();
    heart.moveTo(0, -0.5);
    heart.bezierCurveTo(-0.3, -0.1, -0.62, 0.04, -0.62, 0.32);
    heart.bezierCurveTo(-0.62, 0.6, -0.33, 0.74, -0.13, 0.56);
    heart.bezierCurveTo(-0.05, 0.49, -0.02, 0.42, 0, 0.33);
    heart.bezierCurveTo(0.02, 0.42, 0.05, 0.49, 0.13, 0.56);
    heart.bezierCurveTo(0.33, 0.74, 0.62, 0.6, 0.62, 0.32);
    heart.bezierCurveTo(0.62, 0.04, 0.3, -0.1, 0, -0.5);

    const waterGeo = new THREE.ShapeGeometry(heart, 36);
    waterGeo.rotateX(-Math.PI / 2);
    const water = new THREE.Mesh(
      waterGeo,
      new THREE.MeshStandardMaterial({
        color: 0x1e5288,
        roughness: 0.15,
        metalness: 0.62
      })
    );
    water.receiveShadow = true;
    placeLocal(water, waterY);

    // Margelle en pierre (anneau extrudé) et promenade pavée qui suivent le contour du cœur
    const outline = heart.getPoints(20);
    const ring = (k0: number, k1: number) => {
      const s = new THREE.Shape(outline.map((p) => p.clone().multiplyScalar(k1)));
      s.holes.push(new THREE.Path(outline.map((p) => p.clone().multiplyScalar(k0))));
      return s;
    };
    const quayGeo = new THREE.ExtrudeGeometry(ring(1, 1.022), { depth: 0.85, bevelEnabled: false });
    quayGeo.rotateX(-Math.PI / 2);
    const quay = new THREE.Mesh(quayGeo, new THREE.MeshStandardMaterial({ color: 0x8b857b, roughness: 0.88 }));
    quay.castShadow = true;
    quay.receiveShadow = true;
    placeLocal(quay, floorY - 0.35);

    const walkGeo = new THREE.ShapeGeometry(ring(1.02, 1.085));
    walkGeo.rotateX(-Math.PI / 2);
    const walk = new THREE.Mesh(
      walkGeo,
      new THREE.MeshStandardMaterial({
        color: 0xb3a895,
        roughness: 0.93,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      })
    );
    walk.receiveShadow = true;
    placeLocal(walk, floorY + 0.05);

    const island = new THREE.Mesh(
      new THREE.CylinderGeometry(11, 13.5, 1.4, 18),
      new THREE.MeshStandardMaterial({ color: 0x2e8b57, roughness: 0.85 })
    );
    island.position.set(LK.x, waterY + 0.55, LK.z);
    group.add(island);

    // Digue reliant l'île du monument à la rive côté route
    const toRoad = -Math.sign(S.lakeOff);
    const causeway = new THREE.Mesh(
      new THREE.BoxGeometry(100, 0.5, 3.2),
      new THREE.MeshStandardMaterial({ color: 0xa39a8b, roughness: 0.9 })
    );
    const cxl = toRoad * 63;
    causeway.position.set(LK.x + cxl * Math.cos(lakeRot), waterY + 0.18, LK.z - cxl * Math.sin(lakeRot));
    causeway.rotation.y = lakeRot;
    causeway.receiveShadow = true;
    group.add(causeway);

    const obelisk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.9, 1.6, 17, 8),
      new THREE.MeshStandardMaterial({ color: 0xfaf6f0, roughness: 0.6 })
    );
    obelisk.position.set(LK.x, waterY + 9.3, LK.z);
    obelisk.castShadow = true;
    group.add(obelisk);

    const angel = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.7, 0),
      new THREE.MeshStandardMaterial({ color: 0xf4a236, metalness: 0.85, roughness: 0.2 })
    );
    angel.position.set(LK.x, waterY + 18.6, LK.z);
    group.add(angel);

    // Jacarandas tout autour du lac, sur la pelouse au-delà de la promenade
    const cosY = Math.cos(lakeRot);
    const sinY = Math.sin(lakeRot);
    heart.getSpacedPoints(44).slice(0, 44).forEach((p) => {
      const lx = p.x * lakeW * 1.15;
      const lz = -p.y * lakeD * 1.15;
      const wx = LK.x + lx * cosY + lz * sinY;
      const wz = LK.z - lx * sinY + lz * cosY;
      const zr = Math.max(0, Math.min(frame.totalLength - 5, wz));
      const m = road.getRoadSlopeX(zr);
      const len = Math.hypot(m, 1);
      // Distance à l'axe de la route : rien sur le trottoir ni sur le parvis
      if (Math.abs(((wx - road.getRoadX(zr)) - m * (wz - zr)) / len) < 15) return;
      pushTree(wx, floorY - 0.05, wz, 1.15);
    });
  }

  // ---------- 6. Instanciation des jacarandas ----------
  if (treeSpots.length > 0) {
    const { trunk, crown } = buildJacarandaTemplates();
    const trunkMesh = new THREE.InstancedMesh(
      trunk,
      new THREE.MeshStandardMaterial({ color: 0x4a3525, roughness: 0.92 }),
      treeSpots.length
    );
    trunkMesh.name = 'jacarandaTrunk';
    const crownMesh = new THREE.InstancedMesh(
      crown,
      new THREE.MeshStandardMaterial({ roughness: 0.72 }),
      treeSpots.length
    );
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    treeSpots.forEach((spot, i) => {
      dummy.position.set(spot.x, spot.y, spot.z);
      dummy.rotation.set(0, (i * 1.7) % (Math.PI * 2), 0);
      dummy.scale.setScalar(spot.s);
      dummy.updateMatrix();
      trunkMesh.setMatrixAt(i, dummy.matrix);
      crownMesh.setMatrixAt(i, dummy.matrix);
      crownMesh.setColorAt(i, color.setHex(VIOLET_SHADES[i % VIOLET_SHADES.length]));
    });
    trunkMesh.instanceMatrix.needsUpdate = true;
    crownMesh.instanceMatrix.needsUpdate = true;
    if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;
    trunkMesh.castShadow = true;
    crownMesh.castShadow = true;
    group.add(trunkMesh, crownMesh);
  }

  // ---------- 7. Rova Manjakamiadana sur la crête d'Analamanga (visible sur toutes les lignes) ----------
  {
    const site = tanaRovaSite(frame);
    const rova = createRovaPalace();
    rova.scale.setScalar(1.65);
    rova.position.set(site.x, site.top - 1.2, site.z);
    rova.rotation.y = -Math.PI / 3;
    group.add(rova);
  }

  // ---------- 8. Monuments spécifiques par ligne ----------
  if (line.id === 'ligne-119') {
    // Gare Soarano
    const gs = place('gareSoarano', 24);
    const soarano = createGareSoarano(isGolden);
    soarano.position.set(gs.x, gs.y + 0.05, gs.z);
    soarano.rotation.y = gs.yaw + (gs.side > 0 ? -Math.PI / 2 : Math.PI / 2);
    group.add(soarano);

    // Arcades continues de l'Avenue de l'Indépendance (Analakely)
    for (let z = 75; z < S.avenueEnd - 25; z += 36) {
      if (nearStop(z)) continue;
      const yaw = Math.atan2(road.getRoadSlopeX(z), 1);
      const rx = road.getRoadX(z);
      const ry = road.getRoadY(z);

      const leftArc = createAnalakelyArcadeBlock(28, isGolden);
      leftArc.position.set(rx + 10.2, ry + 0.05, z);
      leftArc.rotation.y = yaw;
      group.add(leftArc);

      const rightArc = createAnalakelyArcadeBlock(28, isGolden);
      rightArc.position.set(rx - 10.2, ry + 0.05, z);
      rightArc.rotation.y = yaw + Math.PI;
      group.add(rightArc);
    }

    // Pavillons d'Analakely + parasols
    const pv = place('pavillonsAnalakely', 26);
    const pavData = createPavillonsAnalakely();
    pavData.group.position.set(pv.x, pv.y + 0.05, pv.z);
    pavData.group.rotation.y = pv.yaw;
    group.add(pavData.group);

    if (pavData.parasols.length > 0) {
      const parasolMesh = new THREE.InstancedMesh(
        new THREE.ConeGeometry(1.55, 0.75, 8),
        new THREE.MeshStandardMaterial({ roughness: 0.7 }),
        pavData.parasols.length
      );
      const color = new THREE.Color();
      pavData.parasols.forEach((mat, i) => {
        parasolMesh.setMatrixAt(i, mat);
        parasolMesh.setColorAt(i, color.copy(pavData.parasolColors[i]));
      });
      parasolMesh.instanceMatrix.needsUpdate = true;
      if (parasolMesh.instanceColor) parasolMesh.instanceColor.needsUpdate = true;
      pavData.group.add(parasolMesh);
    }

    // Tunnel d'Ambohijatovo en pierre taillée
    if (S.tunnelEnd > S.tunnelStart) {
      const tunnel = createTunnelAmbohijatovo(road, S.tunnelStart, S.tunnelEnd);
      group.add(tunnel);
    }

    // Hôtel Carlton (rive Nord-Est du lac)
    const ct = place('carlton', 30);
    const carlton = createCarlton(isGolden);
    carlton.position.set(ct.x, ct.y + 0.05, ct.z);
    carlton.rotation.y = ct.yaw + (ct.side > 0 ? -Math.PI / 2 : Math.PI / 2);
    group.add(carlton);

    // Rivière Ikopa à l'Ouest
    {
      const steps = Math.floor((frame.totalLength + 800) / 44);
      const pos: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i <= steps; i++) {
        const z = -300 + i * 44;
        const cx =
          road.getRoadX(Math.max(0, Math.min(frame.totalLength, z))) +
          520 +
          Math.sin(z * 0.004) * 34;
        const cy = -1.05;
        pos.push(cx + 45, cy, z);
        pos.push(cx - 45, cy, z);
        if (i < steps) {
          const b = i * 2;
          idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
        }
      }
      const riverGeo = new THREE.BufferGeometry();
      riverGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      riverGeo.setIndex(idx);
      riverGeo.computeVertexNormals();
      const river = new THREE.Mesh(
        riverGeo,
        new THREE.MeshStandardMaterial({ color: 0x3b6e8c, roughness: 0.2, metalness: 0.5 })
      );
      group.add(river);
    }
  }

  if (line.id === 'ligne-194') {
    // Stade Barea Mahamasina
    const st = place('stadeMahamasina', 46);
    const stadium = createMahamasinaStadium();
    stadium.position.set(st.x, st.y + 0.05, st.z);
    stadium.rotation.y = st.yaw;
    group.add(stadium);

    // Rizières de la plaine de l'Ikopa (vue d'Ankatso)
    {
      const paddyCount = 26;
      const paddyMesh = new THREE.InstancedMesh(
        new THREE.BoxGeometry(26, 0.65, 36),
        new THREE.MeshStandardMaterial({ color: 0x49b058, roughness: 0.55 }),
        paddyCount
      );
      const dummy = new THREE.Object3D();
      for (let i = 0; i < paddyCount; i++) {
        const z = S.campusFrom - 80 + (i * (frame.totalLength - S.campusFrom)) / paddyCount;
        dummy.position.set(
          road.getRoadX(z) - (66 + ((i * 37) % 130)),
          road.getRoadY(z) - 1.8 - ((i * 13) % 3) * 0.8,
          z + ((i * 29) % 20)
        );
        dummy.rotation.set(0, ((i % 5) - 2) * 0.12, 0);
        dummy.updateMatrix();
        paddyMesh.setMatrixAt(i, dummy.matrix);
      }
      paddyMesh.instanceMatrix.needsUpdate = true;
      group.add(paddyMesh);
    }

    // Cathédrale d'Andohalo
    const cd = place('cathedraleAndohalo', 26);
    const cath = createCathedraleAndohalo(isGolden);
    cath.position.set(cd.x, cd.y + 0.05, cd.z);
    cath.rotation.y = cd.yaw + (cd.side > 0 ? -Math.PI / 2 : Math.PI / 2);
    group.add(cath);
  }

  return group;
}