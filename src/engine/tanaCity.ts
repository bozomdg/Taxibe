import * as THREE from 'three';
import type { TaxibeLine } from '../data/madagascarData';
import { quartierAt, type RouteFrame, TANA_LANDMARKS } from './tanaGeo';
import {
  createRovaPalace,
  createMahamasinaStadium,
  JACARANDA_SHADES
} from './malagasyWorld';
import { CITY_GROUND_Y, makeTerrainSampler, puffCrown } from './roadOverhaul';
import {
  apartmentArchetype,
  type Archetype,
  AWNING_TINTS,
  BRICK_TINTS,
  buildRetainingWallsAndStairs,
  campusArchetype,
  campusPavilionArchetype,
  commercialArchetype,
  type CulledChunks,
  instantiateArchetypes,
  type Placement,
  POPULAR_WALL_TINTS,
  popularArchetype,
  STUCCO_TINTS,
  TOLE_TINTS,
  TRANO_COUNT,
  tranoGasyArchetype
} from './malagasyArchitecture';
import { crowdGeometry } from './malagasyCharacters';
import { matAwning, matBrick, matGlass, matRoofTile, matStone, matStucco, matVertexColor, matWood } from './pbrMaterials';

/**
 * tanaCity — Couche architecturale d'Antananarivo :
 * - Arcades coloniales d'Analakely (Avenue de l'Indépendance)
 * - Tunnel d'Ambohijatovo en pierre taillée
 * - Maisons traditionnelles en briques rouges à varangues en bois étagées sur collines
 * - Murs de soutènement en granit & escaliers publics des Hautes Terres
 * - Ligne 119 : bâti par quartier (quartierAt), d'après des photos Wikimedia Commons —
 *   tôle et murs peints aux 67 Ha, immeubles à Ampefiloha, brique du campus d'Ankatso
 */

interface LandmarkPlacement {
  x: number;
  y: number;
  z: number;
  side: number;
  yaw: number;
  cross: number;
}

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
function createAnalakelyArcadeBlock(length: number): THREE.Group {
  const g = new THREE.Group();
  const wallMat = matStucco('#eadbc8');
  const ochreTrim = matStucco('#c86d44');
  const roofMat = matRoofTile();
  const interiorMat = new THREE.MeshStandardMaterial({ color: 0x29211d, roughness: 0.92 });
  const winMat = matGlass(true);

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
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x4c6b3c, roughness: 0.94 });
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

    // Masse de la colline au-dessus du tunnel
    const hillCap = new THREE.Mesh(new THREE.BoxGeometry(34, 6.5, segLen + 1), hillMat);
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
    g.add(portal);
  });

  return g;
}

/** Gare Soarano — façade coloniale crème, horloge centrale, toit mansardé */
function createGareSoarano(): THREE.Group {
  const g = new THREE.Group();
  const creamMat = matStucco('#e7dcc8');
  const trimMat = matStucco('#faf6f0');
  const roofMat = matRoofTile();
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x261c18, roughness: 0.9 });
  const windowMat = matGlass(true);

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
function createCarlton(): THREE.Group {
  const g = new THREE.Group();
  const brickMat = matBrick();
  const trimMat = matStucco('#faf6f0');
  const windowMat = matGlass(true);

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
  const creamMat = matStone();
  const slateMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.75 });
  // vitrail de la rosace, illuminé de l'intérieur en Golden Hour
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1e3a8a,
    emissive: 0x8b5cf6,
    emissiveIntensity: isGolden ? 0.9 : 0.1,
    roughness: 0.1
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

  // touffe centrale réduite et lobes écartés : une seule grosse boule se lisait comme un champignon
  const puffs: [number, number, number, number][] = [
    [0, 5.6, 0, 1.9],
    [1.7, 4.9, 0.9, 1.7],
    [-1.6, 5.1, -0.9, 1.75],
    [0.5, 6.4, -1.2, 1.5],
    [-0.7, 6.0, 1.4, 1.45]
  ];
  // ombre par facette multipliée par la couleur d'instance
  return { trunk, crown: puffCrown(puffs, [1.2, 0.75, 1.2], 3.6, 7.0) };
}

/**
 * Construit le tissu urbain dense d'Antananarivo :
 * - Maisons traditionnelles en briques rouges avec toits à deux pans et varangues en bois
 * - Murs de soutènement en granit et escaliers de colline
 * - Immeubles collectifs des 67 Ha & échoppes/gargotes de bord de route
 */
function buildTanaUrbanFabric(
  group: THREE.Group,
  line: TaxibeLine,
  frame: RouteFrame
): CulledChunks[] {
  const road = frame.road;
  const S = frame.sectors;
  const stopList = Object.values(frame.stopZ);
  const nearStop = (z: number) => stopList.some((sz) => Math.abs(sz - z) < 17);
  const nearBusyStop = (z: number) => stopList.some((sz) => Math.abs(sz - z) < 110);
  const terrain = makeTerrainSampler(line, road, S);

  // 1. Murs de soutènement en granit le long des rampes et collines
  const wallTransforms: { x: number; y: number; z: number; yaw: number; h: number }[] = [];
  const stairTransforms: { x: number; y: number; z: number; yaw: number; side: number }[] = [];
  const builtPlacements = new Map<Archetype, Placement[]>();
  const build = (arch: Archetype, placement: Placement) => {
    const list = builtPlacements.get(arch) ?? [];
    list.push(placement);
    builtPlacements.set(arch, list);
  };
  const crowdSpots: { x: number; y: number; z: number; yaw: number }[] = [];

  const pavilionZ = frame.totalLength - 150;
  for (let z = 30; z < frame.totalLength - 30; z += 14) {
    if (nearStop(z)) continue;
    if (
      line.id === 'ligne-119' &&
      z > S.tunnelStart - 10 &&
      z < S.tunnelEnd + 10
    ) {
      continue;
    }

    const rx = road.getRoadX(z);
    const ry = road.getRoadY(z);
    const yaw = Math.atan2(road.getRoadSlopeX(z), 1);

    for (const side of [-1, 1]) {
      // Ne pas bloquer le Lac Anosy ni le Stade Mahamasina
      if (
        line.id === 'ligne-119' &&
        z > S.lakeStart &&
        z < S.lakeEnd &&
        side === S.lakeSide
      ) {
        continue;
      }
      if (line.id === 'ligne-194' && Math.abs(z - S.stadiumZ) < 65 && side === 1) {
        continue;
      }

      // Murs de soutènement en pierre de Tana (bordure immédiate x = ±10.2m)
      // Ligne 119 : murs par tronçons sur les seuls quartiers de colline ; ailleurs la rue
      // reste ouverte sur les façades (comme sur les photos d'Ampefiloha et d'Ambohijatovo).
      const q119 = quartierAt(S, z);
      const isHillSlope =
        line.id === 'ligne-194' ||
        (line.id === 'ligne-119'
          ? (q119 === 'ambohijatovo' || q119 === 'colline' || q119 === 'ambanidia') &&
            Math.floor(z / 84) % 3 === (side > 0 ? 0 : 1)
          : (z > S.avenueEnd && z < S.lakeStart) || z > S.blocksFrom);
      if (isHillSlope) {
        const wallH = line.id === 'ligne-194' ? 4.2 + ((z * 7) % 3) : 2.6;
        wallTransforms.push({
          x: rx + side * 10.4,
          y: ry + wallH * 0.5 - 0.3,
          z,
          yaw,
          h: wallH
        });

        // Escaliers en pierre grimpant entre les maisons toutes les 70m
        if (Math.floor(z / 14) % 5 === 0) {
          stairTransforms.push({
            x: rx + side * 12.2,
            y: ry + 1.8,
            z: z + 7,
            yaw,
            side
          });
        }
      }

      // Maisons traditionnelles (Trano Gasy) étagées sur les collines,
      // immeubles commerçants en front de rue aux 67 Ha et autour des arrêts animés
      const inAnalakelyArcades = line.id === 'ligne-119' && z < S.avenueEnd;
      if (!inAnalakelyArcades) {
        const tiers = line.id === 'ligne-194' ? 3 : 2;
        let lateral = 12.6;
        for (let tier = 0; tier < tiers; tier++) {
          const zz = z + (tier % 2) * 5.5;
          const q = quartierAt(S, zz);
          // Ankatso : un seul rang de bâtiments, le reste est laissé aux arbres,
          // avec une trouée devant le pavillon
          if (q === 'ankatso' && (tier > 0 || (side > 0 && Math.abs(zz - pavilionZ) < 20))) break;
          const pick = Math.floor(zz / 14) * 7 + tier * 3 + (side > 0 ? 1 : 0);
          const n = Math.abs(pick);
          let arch: Archetype;
          let tints: Record<string, number>;
          let shop = false;
          if (q === '67ha' && !(tier === 0 && n % 5 === 0)) {
            arch = popularArchetype(n);
            tints = { stucco: POPULAR_WALL_TINTS[n % POPULAR_WALL_TINTS.length], tole: TOLE_TINTS[n % TOLE_TINTS.length] };
          } else if (q === 'ampefiloha' && n % 3 !== 0) {
            arch = apartmentArchetype(n);
            tints = { stucco: [0xffffff, 0xece8de, 0xdde2e6][n % 3], brick: BRICK_TINTS[n % BRICK_TINTS.length] };
          } else if (q === 'ankatso') {
            arch = campusArchetype();
            tints = { brick: BRICK_TINTS[n % BRICK_TINTS.length] };
          } else {
            shop = tier === 0 && (q === '67ha' || q === 'ampefiloha' || q === 'ambohijatovo' || nearBusyStop(zz));
            arch = shop ? commercialArchetype(pick) : tranoGasyArchetype(pick);
            // Ambohijatovo : façades coloniales rose et crème
            const stucco = q === 'ambohijatovo' ? [0xe0a39c, 0xf3e6cc, 0xedc7bd][n % 3] : STUCCO_TINTS[n % STUCCO_TINTS.length];
            tints = shop ? { stucco, awning: AWNING_TINTS[n % AWNING_TINTS.length] } : { brick: BRICK_TINTS[n % BRICK_TINTS.length] };
          }
          const off = lateral + arch.halfDepth + (((zz + tier * 19) % 5) / 5) * 1.6;
          lateral = off + arch.halfDepth + 3.5;
          const elevBoost = line.id === 'ligne-194' ? tier * 4.8 + ((zz * 3 + tier) % 3) * 0.7 : tier * 2.2;
          const p = terrain(zz, side * off);
          const placement: Placement = {
            x: p.x,
            y: p.y + elevBoost * 0.15 - 0.3,
            z: p.z,
            yaw: yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2),
            tints
          };
          build(arch, placement);
          if (shop) {
            // badauds devant les échoppes
            for (let k = 0; k < 2 + (n % 3); k++) {
              const c = terrain(zz - 3 + k * 2.4, side * (11.9 + (k % 2) * 0.5));
              crowdSpots.push({ x: c.x, y: c.y, z: c.z, yaw: placement.yaw + (k % 2 ? 0.6 : -0.9) });
            }
          }
        }
      }
    }
  }

  // Pavillon au toit en zigzag à l'entrée du campus d'Ankatso
  if (line.id === 'ligne-119') {
    const p = terrain(pavilionZ, 22);
    build(campusPavilionArchetype(), { x: p.x, y: p.y - 0.3, z: p.z, yaw: Math.atan2(road.getRoadSlopeX(pavilionZ), 1) - Math.PI / 2 });
  }

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const culled: CulledChunks[] = [];

  // Murs de soutènement en pierre (barbacanes) + escaliers de quartier
  culled.push(buildRetainingWallsAndStairs(group, wallTransforms, stairTransforms));

  // Trano Gasy et immeubles commerçants, instanciés par tronçons de route
  culled.push(
    instantiateArchetypes(group, [...builtPlacements].map(([arch, placements]) => ({ arch, placements })))
  );

  // Foule d'arrière-plan devant les boutiques (silhouettes instanciées)
  const CROWD_VARIANTS = 6;
  for (let v = 0; v < CROWD_VARIANTS; v++) {
    const spots = crowdSpots.filter((_, i) => i % CROWD_VARIANTS === v);
    if (!spots.length) continue;
    const im = new THREE.InstancedMesh(crowdGeometry(v), matVertexColor(0.85), spots.length);
    spots.forEach((s, i) => {
      dummy.position.set(s.x, s.y + 0.15, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.setScalar(0.94 + ((i * 7) % 5) * 0.03);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = true;
    group.add(im);
  }

  // 2. Échoppes & gargotes colorées au bord des trottoirs (vie de rue de Tana)
  const stallSpots: { x: number; y: number; z: number; yaw: number }[] = [];
  for (let z = 75; z < frame.totalLength - 60; z += 42) {
    if (nearStop(z) || quartierAt(S, z) === 'ankatso') continue;
    if (line.id === 'ligne-119' && z > S.tunnelStart - 15 && z < S.tunnelEnd + 15) continue;
    const side = Math.floor(z / 42) % 2 === 0 ? 1 : -1;
    // berge du lac dégagée
    if (line.hasLakeAnosy && side === S.lakeSide && z > S.lakeStart && z < S.lakeEnd) continue;
    stallSpots.push({
      x: road.getRoadX(z) + side * 8.9,
      y: road.getRoadY(z) + 0.05,
      z,
      yaw: Math.atan2(road.getRoadSlopeX(z), 1)
    });
  }
  if (stallSpots.length > 0) {
    const boothMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(2.1, 2.2, 3.2), matWood(), stallSpots.length);
    const awningMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(2.8, 0.14, 3.6), matAwning(), stallSpots.length);
    stallSpots.forEach((st, i) => {
      dummy.position.set(st.x, st.y + 1.1, st.z);
      dummy.rotation.set(0, st.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      boothMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(st.x, st.y + 2.35, st.z);
      dummy.updateMatrix();
      awningMesh.setMatrixAt(i, dummy.matrix);
      awningMesh.setColorAt(i, color.setHex(AWNING_TINTS[i % AWNING_TINTS.length]));
    });
    boothMesh.instanceMatrix.needsUpdate = true;
    awningMesh.instanceMatrix.needsUpdate = true;
    if (awningMesh.instanceColor) awningMesh.instanceColor.needsUpdate = true;
    boothMesh.castShadow = awningMesh.castShadow = true;
    group.add(boothMesh, awningMesh);
  }

  // 3. Rues transversales aux intersections pour casser la monotonie linéaire
  const crossZList =
    line.id === 'ligne-119'
      ? [
        S.blocksFrom - 60,
        S.blocksFrom + 160,
        S.lakeStart - 140,
        S.lakeEnd - 120,
        S.lakeEnd + 120,
        S.lakeEnd + 420
      ]
      : [S.stadiumZ + 95, S.climbStart + 180, S.housesUntil - 160, S.campusFrom + 120];
  const crossRoadMat = new THREE.MeshStandardMaterial({ color: 0x3f3f46, roughness: 0.9 });
  crossZList.forEach((cz, idx) => {
    if (cz <= 25 || cz >= frame.totalLength - 25 || nearStop(cz)) return;
    const side = idx % 2 === 0 ? 1 : -1;
    const crossRoad = new THREE.Mesh(new THREE.BoxGeometry(36, 0.12, 8.5), crossRoadMat);
    crossRoad.position.set(road.getRoadX(cz) + side * 24, road.getRoadY(cz) + 0.02, cz);
    crossRoad.rotation.y = Math.atan2(road.getRoadSlopeX(cz), 1);
    group.add(crossRoad);
  });
  return culled;
}

// la plaine de base est définie avec le relief (roadOverhaul), qui ne descend plus sous elle en ville
export { CITY_GROUND_Y };

/**
 * Construit toute la couche urbaine géoréférencée d'Antananarivo
 * et l'ajoute à la scène.
 */
export function buildTanaCity(
  scene: THREE.Scene,
  line: TaxibeLine,
  frame: RouteFrame,
  isGolden: boolean
): { group: THREE.Group; update: (playerZ: number) => void } {
  const group = new THREE.Group();
  scene.add(group);
  const road = frame.road;
  const place = buildLandmarkPlacer(frame);
  const S = frame.sectors;
  const culled: CulledChunks[] = [];

  // ---------- 1. Plaine de base ----------
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(2600, frame.totalLength + 1800),
    // plaine lointaine : latérite mêlée d'herbe, moins saturée que le sol au bord de la route
    new THREE.MeshStandardMaterial({ color: new THREE.Color(line.groundHex).lerp(new THREE.Color(0x5f6a3a), 0.5), roughness: 0.96 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, CITY_GROUND_Y, frame.totalLength * 0.5);
  group.add(ground);

  // ---------- 2. Tissu urbain tananarivien dense (briques rouges, murs en pierre, 67 Ha) ----------
  culled.push(...buildTanaUrbanFabric(group, line, frame));

  // ---------- 3. Collines-skyline (Tana la ville aux Mille Collines) ----------
  {
    const hillCount = 130;
    const hillGeo = new THREE.IcosahedronGeometry(1, 1);
    const hillMesh = new THREE.InstancedMesh(
      hillGeo,
      new THREE.MeshStandardMaterial({ roughness: 0.94 }),
      hillCount
    );
    const houseCount = 520;
    const skyline: Placement[][] = Array.from({ length: TRANO_COUNT }, () => []);
    const treeCount = 240;
    const treeMesh = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ roughness: 0.85 }),
      treeCount
    );

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const hillCenters: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] =
      [];
    const hillPalette = [0x9a3b26, 0x6b7a3c, 0x8c5a30, 0x7a6a42];

    for (let i = 0; i < hillCount; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const z = (((i * 977) % 1000) / 1000) * frame.totalLength;
      const sx = 65 + ((i * 131) % 90);
      const sy = 18 + ((i * 197) % 34);
      const sz = 65 + ((i * 83) % 90);
      // Collines rapprochées pour encadrer la vallée d'Antananarivo. Le pied reste à 89 m au moins de la route :
      // centrées à 135 m pour un rayon jusqu'à 154 m, les grandes dressaient un dôme nu juste derrière les maisons.
      const x = road.getRoadX(z) + side * (sx * 0.8 + 120 + ((i * 53) % 200));
      const y = road.getRoadY(z) - 3 - sy * 0.16 + sy * 0.5;
      dummy.position.set(x, y, z);
      dummy.scale.set(sx, sy, sz);
      dummy.rotation.set(0, (i % 7) * 0.4, 0);
      dummy.updateMatrix();
      hillMesh.setMatrixAt(i, dummy.matrix);
      hillMesh.setColorAt(i, color.setHex(hillPalette[i % hillPalette.length]));
      hillCenters.push({ x, y, z, sx, sy, sz });
    }

    let hIdx = 0;
    for (let i = 0; i < hillCenters.length && hIdx < houseCount; i++) {
      const h = hillCenters[i];
      const n = 3 + (i % 5);
      for (let k = 0; k < n && hIdx < houseCount; k++) {
        const dx = (((i * 31 + k * 71) % 100) / 100 - 0.5) * h.sx * 0.85;
        const dz = (((i * 57 + k * 43) % 100) / 100 - 0.5) * h.sz * 0.85;
        skyline[(i + k) % TRANO_COUNT].push({
          x: h.x + dx,
          y: h.y + h.sy * 0.42 + ((i + k) % 3) * 1.1 - 1.2,
          z: h.z + dz,
          yaw: ((i * 3 + k) % 8) * 0.7,
          scale: 0.55 + ((i + k) % 4) * 0.08,
          tints: { brick: BRICK_TINTS[(i + k) % BRICK_TINTS.length] }
        });
        hIdx++;
      }
    }
    culled.push(
      instantiateArchetypes(
        group,
        skyline.map((placements, i) => ({ arch: tranoGasyArchetype(i, true), placements })),
        { chunk: 400, viewDistance: 700, shadows: false }
      )
    );

    for (let t = 0; t < treeCount; t++) {
      const h = hillCenters[t % hillCenters.length];
      const dx = (((t * 41) % 100) / 100 - 0.5) * h.sx;
      const dz = (((t * 67) % 100) / 100 - 0.5) * h.sz;
      dummy.position.set(h.x + dx, h.y + h.sy * 0.52 + 2.2, h.z + dz);
      dummy.scale.setScalar(3 + ((t * 13) % 5));
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      treeMesh.setMatrixAt(t, dummy.matrix);
      treeMesh.setColorAt(t, color.setHex(t % 3 === 0 ? 0x3f7a44 : 0x2f6136));
    }

    hillMesh.instanceMatrix.needsUpdate = true;
    treeMesh.instanceMatrix.needsUpdate = true;
    if (hillMesh.instanceColor) hillMesh.instanceColor.needsUpdate = true;
    if (treeMesh.instanceColor) treeMesh.instanceColor.needsUpdate = true;
    group.add(hillMesh, treeMesh);
  }

  // ---------- 4. Jacarandas instanciés ----------
  const treeSpots: { x: number; y: number; z: number; s: number; color?: number }[] = [];
  const pushTree = (x: number, y: number, z: number, s = 1, color?: number) => {
    if (treeSpots.length < 390) treeSpots.push({ x, y, z, s, color });
  };
  const nearStop = (z: number) =>
    Object.values(frame.stopZ).some((sz) => Math.abs(sz - z) < 20);

  if (line.id === 'ligne-119') {
    // Arbres sur les deux sections de colline : avant le lac (Ampefiloha →
    // Anosy) et après le lac (Ambohijatovo → Ankatso).
    for (let z = S.blocksFrom + 40; z < S.lakeStart - 80; z += 44) {
      if (nearStop(z)) continue;
      const side = Math.floor(z / 44) % 2 === 0 ? 1 : -1;
      pushTree(road.getRoadX(z) + side * 8.2, road.getRoadY(z) + 0.05, z, 1.05);
    }
    for (let z = S.lakeEnd + 60; z < frame.totalLength - 60; z += 46) {
      if (nearStop(z)) continue;
      pushTree(road.getRoadX(z) - 8.6, road.getRoadY(z) + 0.05, z + 12, 0.95);
    }
    // Route du campus bordée d'arbres des deux côtés (verts, jaunis et jacarandas)
    for (let z = frame.totalLength - 800; z < frame.totalLength - 20; z += 17) {
      const i = Math.floor(z / 17);
      // rien devant le pavillon
      if (nearStop(z) || (i % 2 && Math.abs(z - (frame.totalLength - 150)) < 22)) continue;
      pushTree(road.getRoadX(z) + (i % 2 ? 11.8 : -11.8), road.getRoadY(z), z, 0.9 + (i % 3) * 0.18, [0x4f7a3a, 0xb59a34, JACARANDA_SHADES[0], 0x3f6b34][i % 4]);
    }
  } else if (line.id === 'ligne-194') {
    for (let z = S.campusFrom; z < frame.totalLength - 60; z += 48) {
      if (nearStop(z)) continue;
      pushTree(road.getRoadX(z) - 9.4, road.getRoadY(z) + 0.05, z, 1.0);
    }
  }

  // ---------- 5. LAC ANOSY EN FORME DE CŒUR ----------
  if (line.hasLakeAnosy) {
    // jacarandas de la berge, le long de la route
    if (line.id === 'ligne-119') {
      for (let z = S.lakeStart + 8; z < S.lakeEnd; z += 17) {
        if (!nearStop(z)) pushTree(road.getRoadX(z) + S.lakeSide * 11.8, road.getRoadY(z) - 0.4, z, 0.95);
      }
    }
    const L = place('lacAnosy', 175);
    const waterY = road.getRoadY(L.z) - 0.5;
    const lakeRot = L.yaw;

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
        color: 0x3f5f48,
        roughness: 0.15,
        metalness: 0.55
      })
    );
    const lakeW = 205;
    const lakeD = 175;
    water.scale.set(lakeW, 1, lakeD);
    water.rotation.y = lakeRot;
    water.position.set(L.x, waterY, L.z);
    group.add(water);

    const quayGeo = new THREE.ShapeGeometry(heart, 36);
    quayGeo.rotateX(-Math.PI / 2);
    const quay = new THREE.Mesh(
      quayGeo,
      new THREE.MeshStandardMaterial({ color: 0x75823f, roughness: 0.95 })
    );
    quay.scale.set(lakeW * 1.07, 1, lakeD * 1.07);
    quay.rotation.y = lakeRot;
    quay.position.set(L.x, waterY - 0.28, L.z);
    group.add(quay);

    const island = new THREE.Mesh(
      new THREE.CylinderGeometry(11, 13.5, 1.4, 18),
      new THREE.MeshStandardMaterial({ color: 0x2e8b57, roughness: 0.85 })
    );
    island.position.set(L.x, waterY + 0.55, L.z);
    group.add(island);

    const obelisk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.9, 1.6, 17, 8),
      new THREE.MeshStandardMaterial({ color: 0xfaf6f0, roughness: 0.6 })
    );
    obelisk.position.set(L.x, waterY + 9.3, L.z);
    obelisk.castShadow = true;
    group.add(obelisk);

    const angel = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.7, 0),
      new THREE.MeshStandardMaterial({ color: 0xf4a236, metalness: 0.85, roughness: 0.2 })
    );
    angel.position.set(L.x, waterY + 18.6, L.z);
    group.add(angel);

    const cosY = Math.cos(lakeRot);
    const sinY = Math.sin(lakeRot);
    for (let k = 0; k < 34; k++) {
      const ang = (k / 34) * Math.PI * 2;
      const lx = Math.cos(ang) * (lakeW * 0.62 + 9);
      const lz = Math.sin(ang) * (lakeD * 0.62 + 9);
      const wx = L.x + lx * cosY + lz * sinY;
      const wz = L.z - lx * sinY + lz * cosY;
      const zTree = Math.max(0, Math.min(frame.totalLength - 5, wz));
      if (Math.abs(wx - road.getRoadX(zTree)) < 10.5) continue;
      pushTree(wx, waterY + 0.1, wz, 1.15);
    }
  }

  // ---------- 6. Instanciation des jacarandas ----------
  if (treeSpots.length > 0) {
    const { trunk, crown } = buildJacarandaTemplates();
    const trunkMesh = new THREE.InstancedMesh(
      trunk,
      new THREE.MeshStandardMaterial({ color: 0x4a3525, roughness: 0.92 }),
      treeSpots.length
    );
    const crownMesh = new THREE.InstancedMesh(
      crown,
      new THREE.MeshStandardMaterial({ roughness: 0.95, vertexColors: true }),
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
      // ±7° de teinte et ±0,04 de clarté par arbre, pour que deux voisins ne soient pas identiques
      crownMesh.setColorAt(i, color.setHex(spot.color ?? JACARANDA_SHADES[i % JACARANDA_SHADES.length]).offsetHSL(Math.sin(i * 7.31) * 0.02, 0, Math.sin(i * 3.17) * 0.04));
    });
    trunkMesh.instanceMatrix.needsUpdate = true;
    crownMesh.instanceMatrix.needsUpdate = true;
    if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;
    trunkMesh.castShadow = true;
    crownMesh.castShadow = true;
    group.add(trunkMesh, crownMesh);

    // tapis de pétales tombés, sur le trottoir (7,2 à 9,9 m de l'axe, 0,26 m au-dessus de la chaussée) : une ellipse
    // le long de la rue sous les arbres en fleur du trottoir ; ailleurs le sol n'est pas connu ici
    const petalSpots = treeSpots.filter((s) => (s.color === undefined || s.color === JACARANDA_SHADES[0]) && Math.abs(s.x - road.getRoadX(s.z)) < 9.9);
    if (petalSpots.length > 0) {
      const petals = new THREE.InstancedMesh(
        new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: 0xa597da, roughness: 0.9, transparent: true, opacity: 0.5, depthWrite: false }),
        petalSpots.length
      );
      petalSpots.forEach((spot, i) => {
        const side = Math.sign(spot.x - road.getRoadX(spot.z));
        dummy.position.set(road.getRoadX(spot.z) + side * 8.55, road.getRoadY(spot.z) + 0.285, spot.z);
        dummy.rotation.set(0, Math.atan2(road.getRoadSlopeX(spot.z), 1), 0);
        dummy.scale.set(1.25, 1, 2.6);
        dummy.updateMatrix();
        petals.setMatrixAt(i, dummy.matrix);
      });
      petals.receiveShadow = true;
      group.add(petals);
    }
  }

  // ---------- 7. Rova Manjakamiadana sur la crête d'Analamanga (visible sur toutes les lignes) ----------
  {
    const rv = place('rova', 135);
    const rovaZ = Math.min(frame.totalLength - 120, Math.max(180, rv.z));
    const rovaSide = line.id === 'ligne-119' ? -1 : rv.side;
    const rovaX = road.getRoadX(rovaZ) + rovaSide * 165;
    const rovaY = road.getRoadY(rovaZ);

    const mound = new THREE.Mesh(
      new THREE.ConeGeometry(92, 34, 22),
      new THREE.MeshStandardMaterial({ color: 0x77684f, roughness: 0.93 })
    );
    mound.scale.set(1, 1, 0.85);
    mound.position.set(rovaX, rovaY + 12, rovaZ);
    group.add(mound);

    const rova = createRovaPalace();
    rova.scale.setScalar(1.65);
    rova.position.set(rovaX, rovaY + 29, rovaZ);
    rova.rotation.y = -Math.PI / 3;
    group.add(rova);
  }

  // ---------- 8. Monuments spécifiques par ligne ----------
  if (line.id === 'ligne-119') {
    // Gare Soarano
    const gs = place('gareSoarano', 24);
    const soarano = createGareSoarano();
    soarano.position.set(gs.x, gs.y + 0.05, gs.z);
    soarano.rotation.y = gs.yaw + (gs.side > 0 ? -Math.PI / 2 : Math.PI / 2);
    group.add(soarano);

    // Arcades continues de l'Avenue de l'Indépendance (Analakely)
    for (let z = 75; z < S.avenueEnd - 25; z += 36) {
      if (nearStop(z)) continue;
      const yaw = Math.atan2(road.getRoadSlopeX(z), 1);
      const rx = road.getRoadX(z);
      const ry = road.getRoadY(z);

      const leftArc = createAnalakelyArcadeBlock(28);
      leftArc.position.set(rx + 10.2, ry + 0.05, z);
      leftArc.rotation.y = yaw;
      group.add(leftArc);

      const rightArc = createAnalakelyArcadeBlock(28);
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
    const carlton = createCarlton();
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

  return { group, update: (z: number) => culled.forEach((c) => c.update(z)) };
}