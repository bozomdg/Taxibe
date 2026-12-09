
import * as THREE from 'three';
import { TaxibeLine, TaxibeVehicleSpec } from '../data/madagascarData';
import {
  createLicensePlateTexture,
  createLineSignTexture
} from './proceduralTextures';
import { glowTexture } from './pbrMaterials';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ArticulatedPersonRig, createArticulatedPerson } from './malagasyCharacters';
import { buildCockpitModel, buildWipers, type CockpitArms } from './cockpitModel';
import { createWindshieldRain, type WindshieldRainSystem } from './windshieldRain';
import { buildEngineBay, type EngineBayRig } from './engineBay';
export type { CockpitArms } from './cockpitModel';

export interface TaxibeModelRig {
  root: THREE.Group;
  chassis: THREE.Group;
  /** [FL (+X, +Z), FR (-X, +Z), RL (+X, -Z), RR (-X, -Z)] */
  wheelMeshes: THREE.Group[];
  frontSteerPivots: THREE.Group[];
  slidingDoor: THREE.Group;
  steeringWheel: THREE.Group;
  /** Mains du chauffeur */
  wheelHands: THREE.Group;
  cockpitLeftHand: THREE.Group;
  cockpitRightHand: THREE.Group;
  cockpitLeftWheelAnchor: THREE.Object3D;
  cockpitRightWheelAnchor: THREE.Object3D;
  /** Groupe complet de l'habitacle (tableau de bord, coque intérieure, volant) */
  cockpitGroup: THREE.Group;
  /** Avant-bras reliés aux poignets */
  cockpitArms: CockpitArms;
  /** Aiguilles du combiné d'instruments */
  instrumentNeedles: {
    speed: THREE.Object3D;
    tach: THREE.Object3D;
    fuel: THREE.Object3D;
    temp: THREE.Object3D;
  };
  /** Essuie-glaces (pivots animés) */
  wipers: THREE.Group[];
  /** Organes de l'habitacle cliquables en vue chauffeur */
  cockpitControls: THREE.Object3D[];
  ignitionKey: THREE.Group;
  keyPivot: THREE.Group;
  chokeKnob: THREE.Group;
  gearLever: THREE.Group;
  gearKnob: THREE.Object3D;
  handbrakeArm: THREE.Group;
  handbrakeGrip: THREE.Object3D;
  headlightStalk: THREE.Group;
  wiperStalk: THREE.Group;
  headlightLamp: THREE.Mesh;
  headlightMat: THREE.MeshStandardMaterial;
  headlightBeams: THREE.SpotLight[];
  headlightCones: THREE.Mesh[];
  headlightGlows: THREE.Sprite[];
  footprint: {
    halfWidth: number;
    halfFront: number;
    halfBack: number;
  };
  windshieldRain: WindshieldRainSystem;
  windshieldMat: THREE.MeshStandardMaterial;
  updateOdometer: (totalKm: number) => void;
  heldBeer: THREE.Group;
  heldToka: THREE.Group;
  heldCigarette: THREE.Group;
  cigaretteEmber: THREE.Mesh;
  smokePuffs: THREE.Mesh[];
  driverMouthLocal: THREE.Vector3;
  driverEyeLocal: THREE.Vector3;
  driverRigPosLocal: THREE.Vector3;
  driverRightArm: THREE.Group;
  driverHead: THREE.Group;
  seatedPassengers: THREE.Group[];
  receveur: ArticulatedPersonRig;
  brakeLightMat: THREE.MeshStandardMaterial;
  reverseLightMat: THREE.MeshStandardMaterial;
  exhaustLocalPos: THREE.Vector3;
  wheelRadius: number;
  wheelBase: number;
  trackWidth: number;
  /** Charnière du capot : rotation.x = -hoodOpenAngle l'ouvre */
  hoodPivot: THREE.Group;
  hoodOpenAngle: number;
  /** Baie moteur (pièces remplaçables, caméra, rayon) ; invisible tant que le capot est fermé */
  engineBay: EngineBayRig;
  /** Où l'on se tient pour ouvrir le capot (repère caisse) */
  hoodLatch: THREE.Vector3;
}

/**
 * Texture canvas dédiée au bandeau pare-brise bleu dégradé façon Taxi-Brousse Mercedes T1.
 */
function createBlueSunstripTexture(motto: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 96);
  grad.addColorStop(0, '#0c4a6e');
  grad.addColorStop(0.55, '#0284c7');
  grad.addColorStop(0.85, '#38bdf8');
  grad.addColorStop(1, 'rgba(56, 189, 248, 0.15)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 96);

  // Liseré blanc fin
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillRect(0, 72, 512, 4);

  const cleanMotto = motto.replace(/[«»]/g, '').trim();
  if (cleanMotto) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cleanMotto, 256, 38);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Texture latérale authentique : haut blanc cassé, bas bleu ciel, liseré jaune remontant à l'arrière,
 * inscription "TAXI-BROUSSE" et itinéraire.
 */
function createTaxiBrousseSideTexture(
  line: TaxibeLine,
  mirrorRearSweep: boolean
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Fond haut blanc cassé
  ctx.fillStyle = '#f4f2ec';
  ctx.fillRect(0, 0, 1024, 256);

  // Bas bleu ciel avec remontée diagonale à l'arrière
  ctx.fillStyle = '#1d7ec2';
  ctx.beginPath();
  if (!mirrorRearSweep) {
    ctx.moveTo(0, 32);
    ctx.lineTo(135, 32);
    ctx.lineTo(235, 118);
    ctx.lineTo(1024, 118);
    ctx.lineTo(1024, 256);
    ctx.lineTo(0, 256);
  } else {
    ctx.moveTo(0, 118);
    ctx.lineTo(789, 118);
    ctx.lineTo(889, 32);
    ctx.lineTo(1024, 32);
    ctx.lineTo(1024, 256);
    ctx.lineTo(0, 256);
  }
  ctx.closePath();
  ctx.fill();

  // Liseré jaune d'or longeant la séparation blanc/bleu
  ctx.strokeStyle = '#eab308';
  ctx.lineWidth = 11;
  ctx.beginPath();
  if (!mirrorRearSweep) {
    ctx.moveTo(0, 30);
    ctx.lineTo(135, 30);
    ctx.lineTo(235, 116);
    ctx.lineTo(1024, 116);
  } else {
    ctx.moveTo(0, 116);
    ctx.lineTo(789, 116);
    ctx.lineTo(889, 30);
    ctx.lineTo(1024, 30);
  }
  ctx.stroke();

  // Marquage "TAXI-BROUSSE" sur la bande blanche
  ctx.fillStyle = '#16324f';
  ctx.font = '900 44px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TAXI-BROUSSE', 512, 68);

  // Sous-titre de ligne sur la bande bleue
  const routeLabel =
    line.id === 'kofmad-rn7'
      ? 'ANTANANARIVO - ANTSIRABE'
      : `LIGNE ${line.number} • ANTANANARIVO`;
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText(routeLabel, 512, 162);

  // poussière de latérite en bas de caisse
  const dirt = ctx.createLinearGradient(0, 180, 0, 256);
  dirt.addColorStop(0, 'rgba(130,70,40,0)');
  dirt.addColorStop(1, 'rgba(130,70,40,0.7)');
  ctx.fillStyle = dirt;
  ctx.fillRect(0, 180, 1024, 76);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Roue utilitaire Mercedes T1 sculptée (pneu à flancs arrondis, jante acier gris clair, moyeu et écrous).
 */
function createSculptedWheel(radius: number, width: number, isDualRear = false): THREE.Group {
  const wheelGroup = new THREE.Group();
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x1b1c20,
    roughness: 0.9,
    metalness: 0.05
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.36,
    metalness: 0.78
  });
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0x27272a,
    roughness: 0.45,
    metalness: 0.7
  });

  const buildSingleTire = (xOffset: number, flipDish: boolean) => {
    const unit = new THREE.Group();
    unit.position.x = xOffset;
    const hw = width * 0.5;
    const rRim = radius * 0.55;
    const rMid = radius * 0.82;
    const tirePts = [
      new THREE.Vector2(rRim, -hw * 0.82),
      new THREE.Vector2(rMid, -hw),
      new THREE.Vector2(radius * 0.98, -hw * 0.78),
      new THREE.Vector2(radius, -hw * 0.44),
      new THREE.Vector2(radius, hw * 0.44),
      new THREE.Vector2(radius * 0.98, hw * 0.78),
      new THREE.Vector2(rMid, hw),
      new THREE.Vector2(rRim, hw * 0.82)
    ];
    const tireGeo = new THREE.LatheGeometry(tirePts, 24);
    tireGeo.rotateZ(Math.PI / 2);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    unit.add(tire);

    const dishSign = flipDish ? -1 : 1;
    const rimPts = [
      new THREE.Vector2(0.04, dishSign * hw * 0.42),
      new THREE.Vector2(rRim * 0.54, dishSign * hw * 0.54),
      new THREE.Vector2(rRim * 0.74, dishSign * hw * 0.2),
      new THREE.Vector2(rRim, dishSign * hw * 0.8),
      new THREE.Vector2(rRim, -dishSign * hw * 0.8),
      new THREE.Vector2(rRim * 0.68, -dishSign * hw * 0.32),
      new THREE.Vector2(0.04, -dishSign * hw * 0.32)
    ];
    const rimGeo = new THREE.LatheGeometry(rimPts, 20);
    rimGeo.rotateZ(Math.PI / 2);
    unit.add(new THREE.Mesh(rimGeo, rimMat));

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.21, radius * 0.23, width * 0.74, 12),
      hubMat
    );
    cap.rotation.z = Math.PI / 2;
    unit.add(cap);

    const lugGeo = new THREE.CylinderGeometry(0.015, 0.015, width * 0.72, 6);
    lugGeo.rotateZ(Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const lug = new THREE.Mesh(lugGeo, rimMat);
      lug.position.set(0, Math.cos(a) * rRim * 0.42, Math.sin(a) * rRim * 0.42);
      unit.add(lug);
    }
    return unit;
  };

  if (isDualRear) {
    const spacing = width * 0.54;
    wheelGroup.add(buildSingleTire(-spacing, true));
    wheelGroup.add(buildSingleTire(spacing, false));
  } else {
    wheelGroup.add(buildSingleTire(0, false));
  }
  return wheelGroup;
}

/**
 * Étoile Mercedes-Benz 3 branches chromée.
 */
function createMercedesEmblem(radius: number): THREE.Group {
  const g = new THREE.Group();
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    metalness: 0.94,
    roughness: 0.14
  });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.12, 8, 22), chromeMat);
  g.add(ring);
  for (let i = 0; i < 3; i++) {
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(radius * 0.13, radius * 0.95, radius * 0.1),
      chromeMat
    );
    const angle = (i * Math.PI * 2) / 3;
    spoke.position.set(Math.sin(angle) * radius * 0.45, Math.cos(angle) * radius * 0.45, 0);
    spoke.rotation.z = -angle;
    g.add(spoke);
  }
  return g;
}

interface HullStation {
  z: number;
  halfWBot: number;
  halfWMid: number;
  halfWTop: number;
  yBot: number;
  yMid: number;
  yRoofEdge: number;
  yRoofCrown: number;
}

function createLoftedBodyGeometry(stations: HullStation[]): THREE.BufferGeometry {
  const ptsPerRing = 10;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let s = 0; s < stations.length; s++) {
    const st = stations[s];
    const ySh = st.yMid + (st.yRoofEdge - st.yMid) * 0.55;
    const hwSh = THREE.MathUtils.lerp(st.halfWMid, st.halfWTop, 0.48);
    const ring: [number, number][] = [
      [st.halfWBot, st.yBot],
      [st.halfWMid, st.yMid],
      [hwSh, ySh],
      [st.halfWTop, st.yRoofEdge],
      [0, st.yRoofCrown],
      [-st.halfWTop, st.yRoofEdge],
      [-hwSh, ySh],
      [-st.halfWMid, st.yMid],
      [-st.halfWBot, st.yBot],
      [0, st.yBot - 0.02]
    ];
    const vCoord = s / (stations.length - 1);
    for (let p = 0; p < ptsPerRing; p++) {
      positions.push(ring[p][0], ring[p][1], st.z);
      uvs.push(p / ptsPerRing, vCoord);
    }
    if (s < stations.length - 1) {
      const a0 = s * ptsPerRing;
      const b0 = (s + 1) * ptsPerRing;
      for (let p = 0; p < ptsPerRing; p++) {
        const pNext = (p + 1) % ptsPerRing;
        indices.push(a0 + p, b0 + p, a0 + pNext);
        indices.push(a0 + pNext, b0 + p, b0 + pNext);
      }
    }
  }
  const lastBase = (stations.length - 1) * ptsPerRing;
  for (let p = 1; p < ptsPerRing - 1; p++) {
    indices.push(0, p + 1, p);
    indices.push(lastBase, lastBase + p, lastBase + p + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Vélo 3D sanglé sur le côté de la galerie du Taxi-Brousse.
 */
function createRoofBicycle(): THREE.Group {
  const bike = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x0f766e,
    metalness: 0.65,
    roughness: 0.35
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.88 });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.85,
    roughness: 0.25
  });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.8 });

  [-0.54, 0.54].forEach((wz) => {
    const wheel = new THREE.Group();
    wheel.position.set(0, 0.34, wz);
    const tire = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.028, 8, 22), tireMat);
    tire.rotation.y = Math.PI / 2;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.285, 0.014, 6, 22), rimMat);
    rim.rotation.y = Math.PI / 2;
    wheel.add(tire, rim);
    for (let s = 0; s < 6; s++) {
      const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.56, 4), rimMat);
      spoke.rotation.x = (s * Math.PI) / 6;
      wheel.add(spoke);
    }
    bike.add(wheel);
  });

  const topTube = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.62, 6), frameMat);
  topTube.rotation.x = Math.PI / 2;
  topTube.position.set(0, 0.64, 0.02);
  const downTube = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.64, 6), frameMat);
  downTube.rotation.x = 0.85;
  downTube.position.set(0, 0.48, 0.22);
  const seatTube = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.48, 6), frameMat);
  seatTube.rotation.x = -0.22;
  seatTube.position.set(0, 0.52, -0.18);
  const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.54, 6), frameMat);
  fork.rotation.x = -0.32;
  fork.position.set(0, 0.54, 0.44);
  const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.44, 6), rimMat);
  handlebar.rotation.z = Math.PI / 2;
  handlebar.position.set(0, 0.8, 0.36);
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.04, 0.2), seatMat);
  saddle.position.set(0, 0.76, -0.24);
  bike.add(topTube, downTube, seatTube, fork, handlebar, saddle);
  return bike;
}

/**
 * Galerie de toit surchargée façon Taxi-Brousse malgache.
 */
function createMalagasyRoofRack(
  width: number,
  length: number,
  yBase: number,
  zCenter: number
): THREE.Group {
  const rack = new THREE.Group();
  rack.position.set(0, yBase, zCenter);
  const rackBlueMat = new THREE.MeshStandardMaterial({
    color: 0x1d7ec2,
    metalness: 0.65,
    roughness: 0.38
  });
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9 });

  [-width / 2, width / 2].forEach((rx) => {
    const railTop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, length, 8),
      rackBlueMat
    );
    railTop.rotation.x = Math.PI / 2;
    railTop.position.set(rx, 0.24, 0);
    rack.add(railTop);

    const railBot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, length, 8),
      rackBlueMat
    );
    railBot.rotation.x = Math.PI / 2;
    railBot.position.set(rx, 0.07, 0);
    rack.add(railBot);
  });

  [-length / 2, length / 2].forEach((rz) => {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, width, 8), rackBlueMat);
    rail.rotation.z = Math.PI / 2;
    rail.position.set(0, 0.24, rz);
    rack.add(rail);
  });

  const bars = 9;
  for (let i = 0; i < bars; i++) {
    const bz = -length / 2 + (i / (bars - 1)) * length;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, width, 6), rackBlueMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 0.06, bz);
    rack.add(bar);

    [-width / 2, width / 2].forEach((lx) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.28, 0.045), rackBlueMat);
      leg.position.set(lx, 0.11, bz);
      rack.add(leg);
    });
  }

  // sacs de riz ternis, bâche bleue, ballots colorés : plus de boules blanches qui brillent au soleil
  const sackColors = [0xcfc6b2, 0x2f5f8a, 0xb8a27e, 0x9a3b2e, 0xc9bfa8, 0x4f6b3a, 0xa88f6a];
  const sackCoords: [number, number, number, number, number][] = [
    [-0.36, 0.26, 1.18, 0.42, 0.72],
    [0.36, 0.26, 1.15, 0.42, 0.7],
    [-0.36, 0.27, 0.25, 0.44, 0.82],
    [0.36, 0.26, 0.22, 0.42, 0.78],
    [-0.35, 0.26, -0.68, 0.42, 0.78],
    [0.35, 0.27, -0.7, 0.43, 0.8],
    [0.0, 0.25, -1.42, 0.56, 0.58]
  ];

  sackCoords.forEach(([sx, sy, sz, wSack, lSack], idx) => {
    const sackMat = new THREE.MeshStandardMaterial({
      color: sackColors[idx % sackColors.length],
      roughness: 0.94
    });
    const sack = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, lSack * 0.55, 6, 10), sackMat);
    sack.rotation.x = Math.PI / 2;
    sack.scale.set(wSack / 0.44, 1.0, 0.78);
    sack.position.set(sx, sy, sz);
    sack.castShadow = true;
    rack.add(sack);

    const strap = new THREE.Mesh(new THREE.BoxGeometry(wSack + 0.04, 0.42, 0.03), ropeMat);
    strap.position.set(sx, sy, sz);
    rack.add(strap);
  });

  // carton, malle, ballot rouge, bâche verte, natte ocre : fini les blocs crème identiques
  const upperParcels: [number, number, number, number, number, number, number][] = [
    [-0.18, 0.62, 0.92, 0.62, 0.34, 0.68, 0x9c7448],
    [0.24, 0.6, 0.35, 0.58, 0.36, 0.74, 0x1e293b],
    [-0.22, 0.62, -0.35, 0.56, 0.36, 0.72, 0x8f3328],
    [0.12, 0.6, -1.05, 0.64, 0.34, 0.66, 0x3f6b4a],
    [0.0, 0.88, 0.15, 0.54, 0.28, 0.85, 0xb58a35]
  ];

  upperParcels.forEach(([px, py, pz, sx, sy, sz, col], i) => {
    const bundle = new THREE.Mesh(
      new RoundedBoxGeometry(sx, sy, sz, 2, 0.07),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.88 })
    );
    bundle.position.set(px, py, pz);
    bundle.rotation.y = (i % 2 ? -1 : 1) * 0.09;
    bundle.castShadow = true;
    const strap = new THREE.Mesh(new THREE.BoxGeometry(sx + 0.015, sy + 0.015, 0.035), ropeMat);
    bundle.add(strap);
    rack.add(bundle);
  });

  [0.45, -0.52].forEach((bz, bIdx) => {
    const bike = createRoofBicycle();
    bike.position.set(width * 0.5 + 0.04 + bIdx * 0.05, 0.12, bz);
    bike.rotation.z = -0.08;
    rack.add(bike);
  });

  return rack;
}

/**
 * Construit le Taxi-Brousse Mercedes-Benz T1 (type 207D / 307D / 410D).
 */
export function buildMalagasyTaxibe(
  vehicle: TaxibeVehicleSpec,
  line: TaxibeLine
): TaxibeModelRig {
  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);

  const isBongo = vehicle.id === 'mazda-bongo';
  const bodyW = isBongo ? 2.02 : 2.18;
  const halfW = bodyW * 0.5;
  const bodyL = isBongo ? 4.85 : 5.45;
  const roofY = isBongo ? 2.28 : 2.62;
  const floorY = 0.5;
  const waistY = floorY + 0.88;
  const wheelRadius = isBongo ? 0.35 : 0.4;
  const wheelBase = isBongo ? 2.65 : 3.2;
  const trackWidth = bodyW - 0.16;
  const zFrontAxle = wheelBase * 0.5 + 0.18;
  const zRearAxle = -wheelBase * 0.5 + 0.05;
  // nez allongé : la baie moteur y tient (le Bongo, cabine avancée, en reçoit davantage)
  const noseExtra = isBongo ? 0.5 : 0.28;
  const zFrontBase = bodyL * 0.5;
  const zFront = zFrontBase + noseExtra;
  const zRear = -bodyL * 0.5;

  const whiteBodyMat = new THREE.MeshStandardMaterial({
    color: 0xf4f2ec,
    roughness: 0.36,
    metalness: 0.08
  });
  const skyBlueMat = new THREE.MeshStandardMaterial({
    color: 0x1d7ec2,
    roughness: 0.4,
    metalness: 0.1
  });
  const yellowStripeMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.42,
    metalness: 0.08
  });

  const redStripeMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    roughness: 0.42
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    roughness: 0.78,
    metalness: 0.18
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.16,
    metalness: 0.92
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x2c3a48,
    roughness: 0.08,
    metalness: 0.1,
    // pas de `transmission` : Three.js redessinait toute la scène une 2e fois par image (≈ 1 200 appels de dessin)
    transparent: true,
    opacity: 0.55,
    // vernis = reflet du ciel sur la vitre, sinon elle paraît noire de face
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.6
  });
  const interiorMat = new THREE.MeshStandardMaterial({ color: 0x1f1a17, roughness: 0.92 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.82 });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfef9c3,
    emissive: 0xfef08a,
    emissiveIntensity: 0.95,
    roughness: 0.12
  });
  const amberMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.5
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0x991b1b,
    emissive: 0x450a0a,
    emissiveIntensity: 0.4,
    roughness: 0.3
  });
  const reverseLightMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: 0x000000,
    emissiveIntensity: 0.0
  });

  // --- A. COQUE PRINCIPALE ---
  const topW = halfW - 0.07;
  const botW = halfW - 0.04;
  const cabFrontZ = isBongo ? zFrontBase - 0.58 : zFrontBase - 1.02;
  const hoodTipY = isBongo ? floorY + 0.68 : floorY + 0.66;
  const cowlY = isBongo ? floorY + 0.86 : floorY + 0.88;

  const lowerStations: HullStation[] = [
    {
      z: zRear,
      halfWBot: botW * 0.96,
      halfWMid: halfW * 0.98,
      halfWTop: halfW * 0.97,
      yBot: floorY + 0.04,
      yMid: floorY + 0.45,
      yRoofEdge: waistY,
      yRoofCrown: waistY + 0.01
    },
    {
      z: zRear + 0.25,
      halfWBot: botW,
      halfWMid: halfW,
      halfWTop: halfW,
      yBot: floorY,
      yMid: floorY + 0.45,
      yRoofEdge: waistY,
      yRoofCrown: waistY + 0.01
    },
    {
      z: cabFrontZ + 0.42,
      halfWBot: botW,
      halfWMid: halfW,
      halfWTop: halfW,
      yBot: floorY,
      yMid: floorY + 0.45,
      yRoofEdge: cowlY,
      yRoofCrown: cowlY + 0.02
    }
  ];

  const lowerHull = new THREE.Mesh(createLoftedBodyGeometry(lowerStations), skyBlueMat);
  lowerHull.castShadow = true;
  lowerHull.receiveShadow = true;
  chassis.add(lowerHull);

  // Capot
  const hoodBackZ = cabFrontZ + 0.40;
  const hoodFrontZ = zFront - 0.005;
  const hoodHalfW = halfW * 0.95;
  const hoodSurfaceY = (x: number, z: number) => {
    const t = THREE.MathUtils.clamp((z - hoodBackZ) / (hoodFrontZ - hoodBackZ), 0, 1);
    const base = THREE.MathUtils.lerp(cowlY, hoodTipY, Math.pow(t, 0.85));
    const u = Math.min(1, Math.abs(x) / hoodHalfW);
    const crown = 0.038 * (1 - u * u);
    const shoulder = -0.055 * Math.pow(u, 4);
    const nose = -0.05 * Math.pow(t, 6);
    return base + crown + shoulder + nose;
  };

  const hoodGeo = (() => {
    const nx = 24;
    const nz = 18;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= nx; i++) {
      const u = i / nx;
      const x = -hoodHalfW + u * hoodHalfW * 2;
      for (let j = 0; j <= nz; j++) {
        const v = j / nz;
        const z = hoodBackZ + v * (hoodFrontZ - hoodBackZ);
        positions.push(x, hoodSurfaceY(x, z), z);
        uvs.push(u, v);
      }
    }
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        const a = i * (nz + 1) + j;
        const b = (i + 1) * (nz + 1) + j;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  })();

  // capot articulé : tout ce qui le compose est exprimé dans le repère de la charnière (bord arrière, au bas du pare-brise)
  const hoodPivot = new THREE.Group();
  hoodPivot.name = 'hoodPivot';
  hoodPivot.position.set(0, cowlY, hoodBackZ);
  chassis.add(hoodPivot);
  const hoodHere = (o: THREE.Object3D) => {
    o.position.y -= cowlY;
    o.position.z -= hoodBackZ;
    hoodPivot.add(o);
  };
  hoodGeo.translate(0, -cowlY, -hoodBackZ);
  const hood = new THREE.Mesh(hoodGeo, whiteBodyMat);
  hood.castShadow = true;
  hood.receiveShadow = true;
  hoodPivot.add(hood);
  // doublure grise, vue d'en dessous quand le capot est levé
  hoodPivot.add(new THREE.Mesh(hoodGeo, new THREE.MeshStandardMaterial({ color: 0x8c9094, roughness: 0.75, metalness: 0.3, side: THREE.BackSide })));

  [-0.11, 0.11].forEach((sx) => {
    const segs = 14;
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      const z0 = hoodBackZ + t0 * (hoodFrontZ - hoodBackZ);
      const z1 = hoodBackZ + t1 * (hoodFrontZ - hoodBackZ);
      const y0 = hoodSurfaceY(sx, z0);
      const y1 = hoodSurfaceY(sx, z1);
      const seg = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.008, Math.hypot(z1 - z0, y1 - y0) + 0.004),
        s % 2 === 0 ? yellowStripeMat : redStripeMat
      );
      seg.position.set(sx, (y0 + y1) * 0.5 + 0.008, (z0 + z1) * 0.5);
      seg.rotation.x = Math.atan2(y1 - y0, z1 - z0);
      hoodHere(seg);
    }
  });

  [-1, 1].forEach((side) => {
    const seam = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.012, hoodFrontZ - hoodBackZ - 0.06),
      trimMat
    );
    seam.position.set(
      side * (hoodHalfW - 0.008),
      hoodSurfaceY(side * hoodHalfW, (hoodBackZ + hoodFrontZ) * 0.5) + 0.004,
      (hoodBackZ + hoodFrontZ) * 0.5
    );
    hoodHere(seam);
  });

  // --- nez : tôles extérieures, dessus d'aile, face avant et parois intérieures de la baie ---
  // (la coque lofée ci-dessus s'arrête au pare-feu : ses faces sont tournées vers l'intérieur, vues du dehors
  // elle laissait voir la paroi opposée, d'où le grand triangle sombre sous le capot)
  type P3 = [number, number, number];
  const quadGeo = (quads: P3[][]) => {
    const pos: number[] = [];
    quads.forEach(([a, b, c, d]) => [a, b, c, a, c, d].forEach((p) => pos.push(p[0], p[1], p[2])));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    return geo;
  };
  const zFirewall = cabFrontZ + 0.42;
  const zWall0 = cabFrontZ + 0.35; // là où s'arrête le panneau latéral texturé
  const zPanel = zFront - 0.03; // derrière la calandre
  const sill = floorY + 0.04;
  const innerW = isBongo ? 0.88 : 0.95;
  const wallW = (z: number) => THREE.MathUtils.lerp(halfW, halfW * 0.95, THREE.MathUtils.smoothstep(z, zWall0 + 0.4, zFront));
  const edgeY = (x: number, z: number) =>
    hoodSurfaceY(THREE.MathUtils.clamp(x, -hoodHalfW, hoodHalfW), THREE.MathUtils.clamp(z, hoodBackZ, hoodFrontZ)) - 0.012;
  const outerQ: P3[][] = [];
  const innerQ: P3[][] = [];
  const NZ = 8;
  [-1, 1].forEach((s) => {
    for (let i = 0; i < NZ; i++) {
      const za = zWall0 + ((zPanel - zWall0) * i) / NZ;
      const zb = zWall0 + ((zPanel - zWall0) * (i + 1)) / NZ;
      const [wa, wb] = [wallW(za), wallW(zb)];
      const [ya, yb] = [edgeY(hoodHalfW, za), edgeY(hoodHalfW, zb)];
      outerQ.push([[s * wa, sill, za], [s * wa, ya, za], [s * wb, yb, zb], [s * wb, sill, zb]]);
      if (zb <= zFirewall) continue;
      const zi = Math.max(za, zFirewall);
      const yi = edgeY(hoodHalfW, zi);
      // dessus d'aile (le capot repose dessus) et paroi intérieure grise
      outerQ.push([[s * wa, yi, zi], [s * innerW, yi, zi], [s * innerW, yb, zb], [s * wb, yb, zb]]);
      innerQ.push([[s * innerW, yi, zi], [s * innerW, floorY - 0.02, zi], [s * innerW, floorY - 0.02, zb], [s * innerW, yb, zb]]);
    }
  });
  const frontW = wallW(zPanel);
  const NX = 6;
  for (let i = 0; i < NX; i++) {
    const xa = -frontW + (2 * frontW * i) / NX;
    const xb = -frontW + (2 * frontW * (i + 1)) / NX;
    outerQ.push([[xa, sill, zPanel], [xb, sill, zPanel], [xb, edgeY(xb, hoodFrontZ), zPanel], [xa, edgeY(xa, hoodFrontZ), zPanel]]);
  }
  const noseSkin = new THREE.Mesh(
    quadGeo(outerQ),
    new THREE.MeshStandardMaterial({ color: 0x1d7ec2, roughness: 0.4, metalness: 0.1, side: THREE.DoubleSide })
  );
  noseSkin.castShadow = true;
  noseSkin.receiveShadow = true;
  chassis.add(noseSkin);
  chassis.add(
    new THREE.Mesh(quadGeo(innerQ), new THREE.MeshStandardMaterial({ color: 0x34373b, roughness: 0.85, metalness: 0.2, side: THREE.DoubleSide }))
  );

  // baie moteur : cachée tant que le capot est fermé (≈ 50 appels de dessin économisés)
  // shortcut: le Bongo (cabine avancée) reçoit un nez long et un moteur à l'échelle 0.8, pas une vraie cabine basculante
  const engineBay = buildEngineBay({ zFirewall, zFront, halfInner: innerW, floorY, scale: isBongo ? 0.8 : 1 });
  engineBay.group.visible = false;
  chassis.add(engineBay.group);
  // la lampe de la baie reste visible en permanence (intensité 0) : si le nombre de lumières changeait à l'ouverture du capot,
  // Three.js recompilerait tous les matériaux de la scène d'un coup
  chassis.add(engineBay.light);
  const hoodOpenAngle = 1.2;
  const hoodLatch = new THREE.Vector3(0, hoodTipY, zFront);

  const roofCapStations: HullStation[] = [
    {
      z: zRear,
      halfWBot: topW * 0.96,
      halfWMid: topW * 0.96,
      halfWTop: topW * 0.92,
      yBot: roofY - 0.2,
      yMid: roofY - 0.14,
      yRoofEdge: roofY - 0.08,
      yRoofCrown: roofY
    },
    {
      z: zRear + 0.3,
      halfWBot: topW + 0.02,
      halfWMid: topW + 0.01,
      halfWTop: topW * 0.96,
      yBot: roofY - 0.18,
      yMid: roofY - 0.12,
      yRoofEdge: roofY - 0.05,
      yRoofCrown: roofY + 0.05
    },
    {
      z: cabFrontZ,
      halfWBot: topW + 0.02,
      halfWMid: topW + 0.01,
      halfWTop: topW * 0.96,
      yBot: roofY - 0.18,
      yMid: roofY - 0.12,
      yRoofEdge: roofY - 0.05,
      yRoofCrown: roofY + 0.05
    },
    {
      z: cabFrontZ + 0.2,
      halfWBot: topW * 0.93,
      halfWMid: topW * 0.93,
      halfWTop: topW * 0.88,
      yBot: roofY - 0.2,
      yMid: roofY - 0.15,
      yRoofEdge: roofY - 0.09,
      yRoofCrown: roofY - 0.01
    }
  ];

  const roofCap = new THREE.Mesh(createLoftedBodyGeometry(roofCapStations), whiteBodyMat);
  roofCap.castShadow = true;
  chassis.add(roofCap);

  const sideLen = cabFrontZ + 0.35 - zRear;
  const sideCenterZ = (cabFrontZ + 0.35 + zRear) * 0.5;
  const sidePanelH = waistY - (floorY + 0.06);

  [-1, 1].forEach((side) => {
    const tex = createTaxiBrousseSideTexture(line, side > 0);
    const sideMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.38 });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(sideLen, sidePanelH), sideMat);
    panel.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    panel.position.set(side * (halfW + 0.006), floorY + 0.06 + sidePanelH * 0.5, sideCenterZ);
    chassis.add(panel);
  });

  const wsTopZ = cabFrontZ + 0.15;
  const wsBotZ = cabFrontZ + 0.42;
  const wsTopY = roofY - 0.16;
  const wsBotY = cowlY + 0.02;
  const aPillarLen = Math.hypot(wsTopY - wsBotY, wsBotZ - wsTopZ);
  const aPillarAngle = -Math.atan2(wsBotZ - wsTopZ, wsTopY - wsBotY);
  const winH = roofY - 0.17 - waistY;
  const tumbleAngle = Math.atan2(halfW - topW, winH);

  // faces intérieures en garniture grise (ordre BoxGeometry : +x, -x, +y, -y, +z, -z) : vus du siège,
  // le montant de pare-brise et celui de portière formaient un seul grand aplat crème
  const pillarTrimMat = new THREE.MeshStandardMaterial({ color: 0x4e5156, roughness: 0.85 });
  const trimInside = (side: number, back: boolean) => {
    const mats: THREE.Material[] = Array(6).fill(whiteBodyMat);
    mats[side < 0 ? 0 : 1] = pillarTrimMat;
    if (back) mats[5] = pillarTrimMat;
    return mats;
  };
  [-1, 1].forEach((side) => {
    const aPillar = new THREE.Mesh(new THREE.BoxGeometry(0.11, aPillarLen, 0.12), trimInside(side, true));
    aPillar.position.set(
      side * (topW + 0.005),
      (wsTopY + wsBotY) * 0.5,
      (wsTopZ + wsBotZ) * 0.5
    );
    aPillar.rotation.x = aPillarAngle;
    aPillar.castShadow = true;
    chassis.add(aPillar);

    const pillarZs = [
      zRear + 0.1,
      zRear + 1.08,
      zRear + 2.06,
      zRear + 3.04,
      cabFrontZ + 0.08
    ];
    pillarZs.forEach((pz, pIdx) => {
      const pWidth = pIdx === 0 ? 0.24 : 0.11;
      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, winH + 0.06, pWidth),
        pIdx === pillarZs.length - 1 ? trimInside(side, false) : whiteBodyMat
      );
      pillar.position.set(
        side * THREE.MathUtils.lerp(halfW, topW, 0.5),
        waistY + winH * 0.5,
        pz
      );
      pillar.rotation.z = side * tumbleAngle;
      pillar.castShadow = true;
      chassis.add(pillar);
    });
  });

  // --- B. ARRIÈRE ENTIÈREMENT FERMÉ ---
  const rearUpperWall = new THREE.Mesh(
    new THREE.BoxGeometry(topW * 1.94, winH + 0.08, 0.12),
    whiteBodyMat
  );
  rearUpperWall.position.set(0, waistY + winH * 0.5, zRear + 0.06);
  rearUpperWall.castShadow = true;
  chassis.add(rearUpperWall);

  const rearYellowBand = new THREE.Mesh(
    new THREE.BoxGeometry(halfW * 1.94, 0.06, 0.04),
    yellowStripeMat
  );
  rearYellowBand.position.set(0, waistY + 0.02, zRear - 0.005);
  chassis.add(rearYellowBand);

  const rearDoorSeam = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, roofY - floorY - 0.22, 0.03),
    trimMat
  );
  rearDoorSeam.position.set(0, (roofY + floorY) * 0.5, zRear - 0.005);
  chassis.add(rearDoorSeam);

  // l'arrière est fermé : vitre transparente sur cadre noir = trou noir ; verre teinté opaque qui reflète le ciel
  const rearGlassMat = glassMat.clone();
  rearGlassMat.transparent = false;
  rearGlassMat.opacity = 1;
  rearGlassMat.color.set(0x56667a);
  [-0.43, 0.43].forEach((rx) => {
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(0.74, winH * 0.72, 0.04),
      trimMat
    );
    frame.position.set(rx, waistY + winH * 0.52, zRear - 0.005);
    chassis.add(frame);

    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.64, winH * 0.62),
      rearGlassMat
    );
    glass.rotation.y = Math.PI;
    glass.position.set(rx, waistY + winH * 0.52, zRear - 0.028);
    chassis.add(glass);
  });

  [-halfW * 0.88, halfW * 0.88].forEach((hx) => {
    [floorY + 0.45, waistY + 0.35].forEach((hy) => {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.05), trimMat);
      hinge.position.set(hx, hy, zRear - 0.01);
      chassis.add(hinge);
    });
  });

  const rearHandle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.05), chromeMat);
  rearHandle.position.set(-0.08, waistY - 0.14, zRear - 0.02);
  chassis.add(rearHandle);

  [-halfW * 0.78, halfW * 0.78].forEach((bx) => {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.42, 0.05), trimMat);
    housing.position.set(bx, floorY + 0.36, zRear - 0.005);
    chassis.add(housing);

    const bLight = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.06), brakeLightMat);
    bLight.position.set(bx, floorY + 0.44, zRear - 0.012);
    chassis.add(bLight);

    const turnLight = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.06), amberMat);
    turnLight.position.set(bx, floorY + 0.3, zRear - 0.012);
    chassis.add(turnLight);

    const revLight = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.06), reverseLightMat);
    revLight.position.set(bx, floorY + 0.2, zRear - 0.012);
    chassis.add(revLight);
  });

  const ladderMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.82,
    roughness: 0.35
  });
  const ladderX = 0.56;
  [-0.16, 0.16].forEach((lx) => {
    const rail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, roofY - floorY - 0.08, 6),
      ladderMat
    );
    rail.position.set(ladderX + lx, (roofY + floorY) * 0.5 + 0.04, zRear - 0.11);
    chassis.add(rail);

    [floorY + 0.35, roofY - 0.25].forEach((by) => {
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.12), ladderMat);
      bracket.position.set(ladderX + lx, by, zRear - 0.05);
      chassis.add(bracket);
    });
  });

  for (let r = 0; r < 6; r++) {
    const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.34, 6), ladderMat);
    rung.rotation.z = Math.PI / 2;
    rung.position.set(ladderX, floorY + 0.26 + r * 0.36, zRear - 0.11);
    chassis.add(rung);
  }

  // --- C. HABITACLE INTÉRIEUR, POSTE DE CONDUITE & PASSAGERS ---
  const driverX = isBongo ? 0.44 : 0.46;
  const driverEyeY = floorY + (isBongo ? 1.12 : 1.16);
  const driverEyeZ = wsBotZ - 1.24;

  const cockpit = buildCockpitModel({
    bodyW,
    halfW,
    floorY,
    waistY,
    roofY,
    wsBotY,
    wsBotZ,
    cabFrontZ,
    zRear,
    driverX,
    eyeY: driverEyeY,
    eyeZ: driverEyeZ,
    interiorMat,
    trimMat,
    glassMat
  });
  chassis.add(cockpit.group);

  // L'intérieur du cockpit reste sec quand il pleut dehors
  cockpit.group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mats.forEach((m) => {
      if (m) m.userData.noWet = true;
    });
  });

  const steeringWheel = cockpit.steeringWheel;
  const wheelHands = cockpit.wheelHands;
  const ignitionKey = cockpit.ignitionKey;
  const keyPivot = cockpit.keyPivot;
  const chokeKnob = cockpit.chokeKnob;
  const gearLever = cockpit.gearLever;
  const handbrakeArm = cockpit.handbrakeArm;

  const wipers = buildWipers(2, topW * 2.3, wsBotY + 0.05, wsBotZ + 0.01, aPillarAngle - 0.06);
  wipers.forEach((wiper) => chassis.add(wiper));

  const driverSeat = new THREE.Group();
  const seatCushion = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.44), seatMat);
  seatCushion.position.set(driverX, floorY + 0.28, driverEyeZ - 0.20);
  const seatBackrest = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.12), seatMat);
  seatBackrest.position.set(driverX, floorY + 0.60, driverEyeZ - 0.46);
  seatBackrest.rotation.x = -0.10;
  driverSeat.add(seatCushion, seatBackrest);
  chassis.add(driverSeat);

  const driverRigPosLocal = new THREE.Vector3(driverX, floorY + 0.14, driverEyeZ - 0.02);
  const driverRig = createArticulatedPerson({ seed: 12, seated: true, role: 'driver' });
  driverRig.group.position.copy(driverRigPosLocal);
  chassis.add(driverRig.group);

  const driverEyeLocal = new THREE.Vector3(driverX, driverEyeY, driverEyeZ);

  // Main droite sculptée pour tenir bouteille / cigarette en vue première personne
  const cockpitSkinMat = new THREE.MeshStandardMaterial({ color: 0xa9764f, roughness: 0.56 });
  const driverRightHand = new THREE.Group();
  driverRightHand.position.set(0, -0.32, 0.195);
  const palmMesh = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.054, 0.026), cockpitSkinMat);
  driverRightHand.add(palmMesh);
  [-0.018, -0.006, 0.006, 0.018].forEach((fx) => {
    const finger = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.0072, 0.032, 4, 6),
      cockpitSkinMat
    );
    finger.rotation.x = Math.PI * 0.45;
    finger.position.set(fx, -0.018, 0.022);
    driverRightHand.add(finger);
  });
  const thumbMesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.009, 0.028, 4, 6),
    cockpitSkinMat
  );
  thumbMesh.rotation.set(0.35, 0, -0.5);
  thumbMesh.position.set(0.028, 0.008, 0.015);
  driverRightHand.add(thumbMesh);
  driverRig.rightArm.add(driverRightHand);

  const heldBeer = new THREE.Group();
  heldBeer.position.set(0, -0.31, 0.22);
  const beerBottle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.044, 0.17, 10),
    new THREE.MeshStandardMaterial({ color: 0x9a5b16, roughness: 0.28, metalness: 0.12 })
  );
  beerBottle.position.y = 0.02;
  const beerLabel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0445, 0.0445, 0.065, 10),
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.5 })
  );
  beerLabel.position.y = 0.015;
  const beerNeck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.028, 0.075, 8),
    new THREE.MeshStandardMaterial({ color: 0x9a5b16, roughness: 0.28 })
  );
  beerNeck.position.y = 0.14;
  const beerCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.018, 0.018, 8),
    chromeMat
  );
  beerCap.position.y = 0.182;
  heldBeer.add(beerBottle, beerLabel, beerNeck, beerCap);
  heldBeer.visible = false;
  driverRig.rightArm.add(heldBeer);

  const heldToka = new THREE.Group();
  heldToka.position.set(0, -0.31, 0.22);
  const tokaBottle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.046, 0.056, 0.16, 9),
    new THREE.MeshStandardMaterial({
      color: 0xd97706,
      roughness: 0.22,
      transparent: true,
      opacity: 0.85
    })
  );
  tokaBottle.position.y = 0.015;
  const tokaNeck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.017, 0.03, 0.08, 8),
    new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.25 })
  );
  tokaNeck.position.y = 0.13;
  const tokaStopper = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.016, 0.03, 8),
    seatMat
  );
  tokaStopper.position.y = 0.18;
  heldToka.add(tokaBottle, tokaNeck, tokaStopper);
  heldToka.visible = false;
  driverRig.rightArm.add(heldToka);

  const heldCigarette = new THREE.Group();
  heldCigarette.position.set(0, -0.305, 0.23);
  heldCigarette.rotation.x = 0.72;
  const cigFilter = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 0.032, 8),
    new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.85 })
  );
  cigFilter.rotation.x = Math.PI / 2;
  cigFilter.position.set(0, 0, -0.018);
  const cigBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 0.095, 8),
    new THREE.MeshStandardMaterial({ color: 0xfafaf9, roughness: 0.78 })
  );
  cigBody.rotation.x = Math.PI / 2;
  cigBody.position.set(0, 0, 0.045);
  const cigaretteEmberMat = new THREE.MeshBasicMaterial({ color: 0xff4500 });
  const cigTip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.022, 8),
    cigaretteEmberMat
  );
  cigTip.rotation.x = Math.PI / 2;
  cigTip.position.set(0, 0, 0.102);
  heldCigarette.add(cigFilter, cigBody, cigTip);
  heldCigarette.visible = false;
  driverRig.rightArm.add(heldCigarette);

  const smokePuffs = Array.from({ length: 5 }, () => {
    const puff = new THREE.Mesh(
      new THREE.SphereGeometry(0.048, 8, 6),
      new THREE.MeshBasicMaterial({
        color: 0xe7e5e4,
        transparent: true,
        opacity: 0,
        depthWrite: false
      })
    );
    puff.visible = false;
    chassis.add(puff);
    return puff;
  });

  const driverMouthLocal = new THREE.Vector3(0.46, 1.81, driverEyeLocal.z + 0.18);

  const seatedPassengers: THREE.Group[] = [];
  const seatRows = [zRear + 0.62, zRear + 1.4, zRear + 2.18, zRear + 2.96];
  let seatSeed = 1;
  seatRows.forEach((sz) => {
    const seatCoords = [0.62, 0.2, -0.6, -0.18];
    seatCoords.forEach((sx, cIdx) => {
      const seatBench = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.4, 0.36), seatMat);
      seatBench.position.set(sx, floorY + 0.36, sz);
      chassis.add(seatBench);

      const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.5, 0.08), seatMat);
      seatBack.position.set(sx, floorY + 0.68, sz - 0.15);
      chassis.add(seatBack);

      const pRig = createArticulatedPerson({ seed: seatSeed++ + cIdx * 3, seated: true, lite: true });
      pRig.group.position.set(sx, floorY + 0.24, sz);
      pRig.group.visible = false;
      chassis.add(pRig.group);
      seatedPassengers.push(pRig.group);
    });
  });

  const grabPole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 1.45, 8),
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 })
  );
  grabPole.position.set(-halfW + 0.24, floorY + 0.9, 0.92);
  chassis.add(grabPole);

  // Marchepied de la porte latérale où se tient le receveur
  const doorStep = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 1.05), trimMat);
  doorStep.position.set(-halfW - 0.1, floorY - 0.02, 0.45);
  chassis.add(doorStep);

  const receveur = createArticulatedPerson({ seed: 7, role: 'receveur', gender: 'm' });
  receveur.group.scale.setScalar(0.88);
  receveur.group.position.set(-halfW + 0.32, floorY + 0.18, 0.55);
  receveur.group.rotation.y = -Math.PI / 2;
  chassis.add(receveur.group);

  // --- D. VITRAGES, JOINTS CAOUTCHOUC & PARE-BRISE ---
  const winMidY = waistY + winH * 0.5;
  [-1, 1].forEach((side) => {
    const glassPane = new THREE.Mesh(
      new THREE.PlaneGeometry(cabFrontZ - zRear - 0.28, winH),
      glassMat
    );
    glassPane.rotation.order = 'YXZ';
    glassPane.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    glassPane.rotation.x = tumbleAngle;
    glassPane.position.set(
      side * THREE.MathUtils.lerp(halfW, topW, 0.52),
      winMidY,
      (cabFrontZ + zRear) * 0.5
    );
    chassis.add(glassPane);

    [waistY + 0.02, roofY - 0.18].forEach((jy) => {
      const rubber = new THREE.Mesh(
        new THREE.BoxGeometry(0.03, 0.04, cabFrontZ - zRear - 0.2),
        trimMat
      );
      rubber.position.set(
        side * (jy < waistY + 0.1 ? halfW : topW + 0.01),
        jy,
        (cabFrontZ + zRear) * 0.5
      );
      chassis.add(rubber);
    });
  });

  const wsMidZ = (wsTopZ + wsBotZ) * 0.5;
  const wsMidY = (wsTopY + wsBotY) * 0.5;
  const wsWidth = topW * 1.9;
  const wsHeight = aPillarLen * 0.94;
  // Verre pare-brise sans transmission physique pour laisser voir la pluie 3D au travers en vue 1ère personne
  const windshieldMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.06,
    metalness: 0.14,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const windshield = new THREE.Mesh(
    new THREE.PlaneGeometry(wsWidth, wsHeight),
    windshieldMat
  );
  windshield.position.set(0, wsMidY, wsMidZ);
  windshield.rotation.x = aPillarAngle;
  windshield.renderOrder = 11;
  chassis.add(windshield);

  const wiperWidthSpan = topW * 2.3;
  const windshieldRain = createWindshieldRain(
    wsWidth,
    wsHeight,
    -wiperWidthSpan * 0.28,
    wiperWidthSpan * 0.03,
    0.07,
    0.58
  );
  windshieldRain.mesh.position.set(0, wsMidY, wsMidZ - 0.005);
  windshieldRain.mesh.rotation.x = aPillarAngle;
  chassis.add(windshieldRain.mesh);

  const wsTopRubber = new THREE.Mesh(new THREE.BoxGeometry(topW * 1.94, 0.045, 0.05), trimMat);
  wsTopRubber.position.set(0, wsTopY, wsTopZ + 0.01);
  const wsBotRubber = new THREE.Mesh(new THREE.BoxGeometry(halfW * 1.9, 0.045, 0.05), trimMat);
  wsBotRubber.position.set(0, wsBotY + 0.01, wsBotZ + 0.01);
  chassis.add(wsTopRubber, wsBotRubber);

  const blueSunTex = createBlueSunstripTexture(vehicle.windshieldMotto);
  const topBanner = new THREE.Mesh(
    new THREE.PlaneGeometry(topW * 1.88, 0.22),
    new THREE.MeshBasicMaterial({ map: blueSunTex, transparent: true })
  );
  topBanner.position.set(0, wsTopY - 0.12, wsTopZ + 0.045);
  topBanner.rotation.x = aPillarAngle;
  chassis.add(topBanner);

  const botBlueBand = new THREE.Mesh(
    new THREE.PlaneGeometry(halfW * 1.84, 0.09),
    new THREE.MeshBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0.72 })
  );
  botBlueBand.position.set(0, wsBotY + 0.06, wsBotZ - 0.005);
  botBlueBand.rotation.x = aPillarAngle;
  chassis.add(botBlueBand);

  const signTex = createLineSignTexture(line.number, line.bannerHex, line.name);
  const roofSignBox = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.26, 0.24), trimMat);
  roofSignBox.position.set(0, roofY + 0.13, cabFrontZ - 0.02);
  chassis.add(roofSignBox);

  const roofSignFace = new THREE.Mesh(
    new THREE.PlaneGeometry(1.0, 0.22),
    new THREE.MeshBasicMaterial({ map: signTex })
  );
  roofSignFace.position.set(0, roofY + 0.13, cabFrontZ + 0.105);
  chassis.add(roofSignFace);

  // --- E. CALANDRE, PHARES, PARE-CHOCS & PASSAGES DE ROUES ---
  const grilleY = floorY + 0.45;
  const grilleZ = zFront - 0.01;
  const grilleFrame = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.27, 0.06), trimMat);
  grilleFrame.position.set(0, grilleY, grilleZ);
  chassis.add(grilleFrame);

  for (let s = -1; s <= 1; s++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.022, 0.08), trimMat);
    slat.position.set(0, grilleY + s * 0.068, grilleZ + 0.01);
    chassis.add(slat);
  }

  const star = createMercedesEmblem(0.11);
  star.position.set(0, grilleY, grilleZ + 0.05);
  chassis.add(star);

  [-0.04, 0.04].forEach((vy) => {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.025, 0.04), trimMat);
    vent.position.set(0, floorY + 0.23 + vy, zFront + 0.005);
    chassis.add(vent);
  });

  const headlightBeams: THREE.SpotLight[] = [];
  const headlightCones: THREE.Mesh[] = [];
  const headlightGlows: THREE.Sprite[] = [];

  const coneCanvas = document.createElement('canvas');
  coneCanvas.width = 16;
  coneCanvas.height = 128;
  const coneCtx = coneCanvas.getContext('2d')!;
  const coneGrad = coneCtx.createLinearGradient(0, 0, 0, 128);
  coneGrad.addColorStop(0.0, 'rgba(255, 244, 210, 0.85)');
  coneGrad.addColorStop(0.28, 'rgba(255, 240, 195, 0.36)');
  coneGrad.addColorStop(1.0, 'rgba(255, 236, 180, 0.0)');
  coneCtx.fillStyle = coneGrad;
  coneCtx.fillRect(0, 0, 16, 128);
  const coneTex = new THREE.CanvasTexture(coneCanvas);
  coneTex.colorSpace = THREE.SRGBColorSpace;
  coneTex.needsUpdate = true;

  const coneLen = 16;
  const coneGeo = new THREE.CylinderGeometry(0.11, 2.35, coneLen, 20, 1, true);
  coneGeo.translate(0, -coneLen * 0.5, 0);
  coneGeo.rotateX(-Math.PI / 2);

  const glowTex = glowTexture();

  [-halfW * 0.68, halfW * 0.68].forEach((hx, idx) => {
    const sideSign = idx === 0 ? -1 : 1;
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.25, 0.06), trimMat);
    bezel.position.set(hx, grilleY, grilleZ - 0.005);
    chassis.add(bezel);

    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.21, 0.07), headlightMat);
    lamp.position.set(hx, grilleY, grilleZ + 0.008);
    chassis.add(lamp);

    const beam = new THREE.SpotLight(0xfff4d6, 0, 75, Math.PI / 4.8, 0.6, 1.0);
    beam.position.set(hx, grilleY, grilleZ + 0.06);
    beam.target.position.set(hx * 0.6, 0.0, grilleZ + 26);
    chassis.add(beam, beam.target);
    headlightBeams.push(beam);

    const coneMat = new THREE.MeshBasicMaterial({
      map: coneTex,
      color: 0xfff3d1,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.set(hx, grilleY, grilleZ + 0.06);
    cone.rotation.x = 0.055;
    cone.visible = false;
    chassis.add(cone);
    headlightCones.push(cone);

    const glowMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffe9b3,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const glow = new THREE.Sprite(glowMat);
    glow.position.set(hx, grilleY, grilleZ + 0.08);
    glow.scale.setScalar(1.2);
    glow.visible = false;
    chassis.add(glow);
    headlightGlows.push(glow);

    const blinker = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.21, 0.14), amberMat);
    blinker.position.set(hx + sideSign * 0.2, grilleY, grilleZ - 0.05);
    chassis.add(blinker);
  });

  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.94, 0.2, 0.24), trimMat);
  frontBumper.position.set(0, floorY + 0.08, zFront + 0.02);
  frontBumper.castShadow = true;
  chassis.add(frontBumper);

  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.94, 0.2, 0.2), trimMat);
  rearBumper.position.set(0, floorY + 0.08, zRear - 0.01);
  chassis.add(rearBumper);

  const plateCode = isBongo ? '2190 TAB' : '424 78 50';
  const plateMat = new THREE.MeshBasicMaterial({ map: createLicensePlateTexture(plateCode) });
  const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.11), plateMat);
  frontPlate.position.set(0, floorY + 0.085, zFront + 0.145);
  chassis.add(frontPlate);

  const rearPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.11), plateMat);
  rearPlate.rotation.y = Math.PI;
  rearPlate.position.set(0, floorY + 0.28, zRear - 0.02);
  chassis.add(rearPlate);

  [zFrontAxle, zRearAxle].forEach((az, axIdx) => {
    [-1, 1].forEach((side) => {
      const arch = new THREE.Mesh(
        new THREE.TorusGeometry(wheelRadius + 0.09, 0.055, 8, 18, Math.PI),
        trimMat
      );
      arch.rotation.y = Math.PI / 2;
      arch.position.set(side * (halfW - 0.01), wheelRadius + 0.03, az);
      chassis.add(arch);

      if (axIdx === 1) {
        const mudflap = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.03), trimMat);
        mudflap.position.set(side * (trackWidth * 0.48), 0.23, az - wheelRadius - 0.06);
        chassis.add(mudflap);
      }
    });
  });

  // glace de rétroviseur sur la face -z (vers le conducteur) : reflète l'environnement au lieu d'une dalle noire
  // reflet peint ciel / horizon / route : lisible à coup sûr, sans second rendu
  // shortcut: image fixe, passer à une caméra de rétroviseur seulement si le joueur doit voir le trafic derrière
  const mirrorCanvas = document.createElement('canvas');
  mirrorCanvas.width = 4;
  mirrorCanvas.height = 64;
  const mirrorCtx = mirrorCanvas.getContext('2d')!;
  const mirrorGrad = mirrorCtx.createLinearGradient(0, 0, 0, 64);
  ([[0, '#9fb8d4'], [0.46, '#d9dde0'], [0.52, '#7a5445'], [1, '#4a4a4e']] as const).forEach(([o, c]) => mirrorGrad.addColorStop(o, c));
  mirrorCtx.fillStyle = mirrorGrad;
  mirrorCtx.fillRect(0, 0, 4, 64);
  const mirrorTex = new THREE.CanvasTexture(mirrorCanvas);
  mirrorTex.colorSpace = THREE.SRGBColorSpace;
  const mirrorGlassMat = new THREE.MeshBasicMaterial({ map: mirrorTex });
  const housingMats = [trimMat, trimMat, trimMat, trimMat, trimMat, mirrorGlassMat];
  [-1, 1].forEach((side) => {
    const topArm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.028, 0.028), trimMat);
    topArm.position.set(side * (halfW + 0.1), wsBotY + 0.34, wsBotZ - 0.14);
    const botArm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.028, 0.028), trimMat);
    botArm.position.set(side * (halfW + 0.1), wsBotY + 0.08, wsBotZ - 0.14);
    chassis.add(topArm, botArm);

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.3, 0.06), housingMats);
    housing.position.set(side * (halfW + 0.21), wsBotY + 0.21, wsBotZ - 0.14);
    chassis.add(housing);
  });

  const slidingDoor = new THREE.Group();
  slidingDoor.position.set(-halfW - 0.02, floorY + 0.88, 0.45);
  const doorLower = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.86, 1.12), skyBlueMat);
  doorLower.position.y = -0.44;
  slidingDoor.add(doorLower);

  const doorStripe = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.06, 1.12), yellowStripeMat);
  doorStripe.position.y = 0.0;
  slidingDoor.add(doorStripe);

  const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.68, 0.92), glassMat);
  doorGlass.position.y = 0.42;
  slidingDoor.add(doorGlass);

  const doorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.16), trimMat);
  doorHandle.position.set(-0.02, -0.08, 0.4);
  slidingDoor.add(doorHandle);
  chassis.add(slidingDoor);

  const exhaustPipe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.04, 0.55, 8),
    new THREE.MeshStandardMaterial({ color: 0x3f3f46, metalness: 0.8, roughness: 0.45 })
  );
  exhaustPipe.rotation.x = Math.PI / 2;
  exhaustPipe.position.set(halfW * 0.6, floorY - 0.1, zRear - 0.12);
  chassis.add(exhaustPipe);

  // --- F. GALERIE DE TOIT SURCHARGÉE ---
  const rackLength = isBongo ? 2.85 : 3.55;
  const roofRack = createMalagasyRoofRack(
    bodyW * 0.8,
    rackLength,
    roofY + 0.03,
    -0.55
  );
  chassis.add(roofRack);

  // --- G. 4 ROUES INDÉPENDANTES ---
  const wheelSpecs: [number, number, boolean][] = [
    [trackWidth * 0.5, zFrontAxle, true],
    [-trackWidth * 0.5, zFrontAxle, true],
    [trackWidth * 0.44, zRearAxle, false],
    [-trackWidth * 0.44, zRearAxle, false]
  ];
  const wheelMeshes: THREE.Group[] = [];
  const frontSteerPivots: THREE.Group[] = [];

  wheelSpecs.forEach(([wx, wz, isFront]) => {
    const pivot = new THREE.Group();
    pivot.position.set(wx, wheelRadius, wz);
    root.add(pivot);

    const wMesh = createSculptedWheel(wheelRadius, 0.23, !isFront);
    pivot.add(wMesh);
    wheelMeshes.push(wMesh);
    if (isFront) {
      frontSteerPivots.push(pivot);
    }
  });

  return {
    root,
    chassis,
    wheelMeshes,
    frontSteerPivots,
    slidingDoor,
    steeringWheel,
    wheelHands,
    cockpitLeftHand: cockpit.leftHand,
    cockpitRightHand: cockpit.rightHand,
    cockpitLeftWheelAnchor: cockpit.leftWheelAnchor,
    cockpitRightWheelAnchor: cockpit.rightWheelAnchor,
    cockpitGroup: cockpit.group,
    cockpitArms: cockpit.arms,
    instrumentNeedles: cockpit.needles,
    wipers,
    cockpitControls: cockpit.controls,
    ignitionKey,
    keyPivot,
    chokeKnob,
    gearLever,
    gearKnob: cockpit.gearKnob,
    handbrakeArm,
    handbrakeGrip: cockpit.handbrakeGrip,
    headlightStalk: cockpit.headlightStalk,
    wiperStalk: cockpit.wiperStalk,
    headlightLamp: cockpit.headlightLamp,
    headlightMat,
    headlightBeams,
    headlightCones,
    headlightGlows,
    footprint: {
      halfWidth: halfW,
      halfFront: zFront + 0.14,
      halfBack: -zRear + 0.11
    },
    windshieldRain,
    windshieldMat,
    updateOdometer: cockpit.updateOdometer,
    heldBeer,
    heldToka,
    heldCigarette,
    cigaretteEmber: cigTip,
    smokePuffs,
    driverMouthLocal,
    driverEyeLocal,
    driverRigPosLocal,
    driverRightArm: driverRig.rightArm,
    driverHead: driverRig.head,
    seatedPassengers,
    receveur,
    brakeLightMat,
    reverseLightMat,
    exhaustLocalPos: new THREE.Vector3(halfW * 0.6, floorY - 0.1, zRear - 0.35),
    wheelRadius,
    wheelBase,
    trackWidth,
    hoodPivot,
    hoodOpenAngle,
    engineBay,
    hoodLatch
  };
}
