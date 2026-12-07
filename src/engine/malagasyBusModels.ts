import * as THREE from 'three';
import { TaxibeLine, TaxibeVehicleSpec } from '../data/madagascarData';
import {
  createLicensePlateTexture,
  createLineSignTexture,
  createPuffTexture
} from './proceduralTextures';
import { ArticulatedPersonRig, createArticulatedPerson } from './malagasyCharacters';
import { mergeRigid } from './mergeRigid';

export interface TaxibeModelRig {
  root: THREE.Group;
  chassis: THREE.Group;
  /** [FL (+X, +Z), FR (-X, +Z), RL (+X, -Z), RR (-X, -Z)] */
  wheelMeshes: THREE.Group[];
  frontSteerPivots: THREE.Group[];
  slidingDoor: THREE.Group;
  steeringWheel: THREE.Group;
  /** Aiguilles du tableau de bord : [vitesse, régime] */
  needles: THREE.Mesh[];
  /** Fanion du pare-brise (pivot au plafond) */
  pennant: THREE.Group;
  heldBeer: THREE.Group;
  heldToka: THREE.Group;
  heldCigarette: THREE.Group;
  cigaretteEmber: THREE.Mesh;
  smokePuffs: THREE.Sprite[];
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
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Texture latérale authentique : haut clair, bandeau de couleur, liseré jaune remontant à l'arrière,
 * inscription "TAXI-BROUSSE" et itinéraire.
 */
function createTaxiBrousseSideTexture(
  vehicle: TaxibeVehicleSpec,
  line: TaxibeLine,
  mirrorRearSweep: boolean
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = vehicle.bodyHex;
  ctx.fillRect(0, 0, 1024, 256);

  // Bandeau avec remontée diagonale à l'arrière
  ctx.fillStyle = vehicle.stripeHex;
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

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Balayage des aiguilles : de −135° (zéro) à +135° (maximum), sens horaire. */
const GAUGE_SWEEP = Math.PI * 1.5;
const GAUGE_MAX = { kmh: 120, rpm: 5000 };

export function setGauges(rig: TaxibeModelRig, kmh: number, rpm: number): void {
  rig.needles[0].rotation.z = GAUGE_SWEEP * (0.5 - Math.min(1, kmh / GAUGE_MAX.kmh));
  rig.needles[1].rotation.z = GAUGE_SWEEP * (0.5 - Math.min(1, rpm / GAUGE_MAX.rpm));
}

/** Cadrans km/h (à gauche) et tr/min × 1000 (à droite) */
function createGaugeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 840;
  canvas.height = 400;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#101114';
  ctx.fillRect(0, 0, 840, 400);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ([
    [210, GAUGE_MAX.kmh, 20, 'km/h'],
    [630, GAUGE_MAX.rpm / 1000, 1, 'tr/min ×1000']
  ] as const).forEach(([cx, max, step, unit]) => {
    ctx.strokeStyle = '#8d949e';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, 200, 178, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle = '#f5f5f4';
    for (let v = 0; v <= max; v += step / 2) {
      const a = GAUGE_SWEEP * (v / max - 0.5) - Math.PI / 2;
      const major = v % step === 0;
      ctx.lineWidth = major ? 9 : 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 168, 200 + Math.sin(a) * 168);
      ctx.lineTo(cx + Math.cos(a) * (major ? 138 : 150), 200 + Math.sin(a) * (major ? 138 : 150));
      ctx.stroke();
      ctx.font = 'bold 40px sans-serif';
      if (major) ctx.fillText(String(v), cx + Math.cos(a) * 104, 200 + Math.sin(a) * 104);
    }
    ctx.font = '26px sans-serif';
    ctx.fillText(unit, cx, 318);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Roue utilitaire Mercedes T1 sculptée (pneu à flancs arrondis, jante acier gris clair, moyeu et écrous).
 */
const tireMat = new THREE.MeshStandardMaterial({ color: 0x1b1c20, roughness: 0.9, metalness: 0.05 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.36, metalness: 0.78 });
const hubMat = new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.45, metalness: 0.7 });

function createSculptedWheel(radius: number, width: number, isDualRear = false): THREE.Group {
  const wheelGroup = new THREE.Group();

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
  color: string,
  width: number,
  length: number,
  yBase: number,
  zCenter: number
): THREE.Group {
  const rack = new THREE.Group();
  rack.position.set(0, yBase, zCenter);

  const railMat = new THREE.MeshStandardMaterial({
    color,
    metalness: 0.65,
    roughness: 0.38
  });
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9 });

  [-width / 2, width / 2].forEach((rx) => {
    const railTop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, length, 8),
      railMat
    );
    railTop.rotation.x = Math.PI / 2;
    railTop.position.set(rx, 0.24, 0);
    rack.add(railTop);

    const railBot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, length, 8),
      railMat
    );
    railBot.rotation.x = Math.PI / 2;
    railBot.position.set(rx, 0.07, 0);
    rack.add(railBot);
  });

  [-length / 2, length / 2].forEach((rz) => {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, width, 8), railMat);
    rail.rotation.z = Math.PI / 2;
    rail.position.set(0, 0.24, rz);
    rack.add(rail);
  });

  const bars = 9;
  for (let i = 0; i < bars; i++) {
    const bz = -length / 2 + (i / (bars - 1)) * length;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, width, 6), railMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 0.06, bz);
    rack.add(bar);

    [-width / 2, width / 2].forEach((lx) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.28, 0.045), railMat);
      leg.position.set(lx, 0.11, bz);
      rack.add(leg);
    });
  }

  const sackColors = [0xf1ede4, 0xe6dcc8, 0xd8c3a5, 0xede6d6, 0xcab596];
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

  const upperParcels: [number, number, number, number, number, number, number][] = [
    [-0.18, 0.62, 0.92, 0.62, 0.34, 0.68, 0xd4b895],
    [0.24, 0.6, 0.35, 0.58, 0.36, 0.74, 0x1e293b],
    [-0.22, 0.62, -0.35, 0.56, 0.36, 0.72, 0xb08968],
    [0.12, 0.6, -1.05, 0.64, 0.34, 0.66, 0xe7dec8],
    [0.0, 0.88, 0.15, 0.54, 0.28, 0.85, 0xdfd3be]
  ];

  upperParcels.forEach(([px, py, pz, sx, sy, sz, col]) => {
    const bundle = new THREE.Mesh(
      new THREE.BoxGeometry(sx, sy, sz),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.88 })
    );
    bundle.position.set(px, py, pz);
    bundle.castShadow = true;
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
  const zFront = bodyL * 0.5;
  const zRear = -bodyL * 0.5;

  // Peinture auto avec clearcoat : donne l'aspect vernis humide typique d'une carrosserie
  // laquée. Le clearcoat capture les reflets anisotropes de l'env map PMREM.
  const whiteBodyMat = new THREE.MeshPhysicalMaterial({
    color: vehicle.bodyHex,
    roughness: 0.48,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.1
  });
  const bandMat = new THREE.MeshPhysicalMaterial({
    color: vehicle.stripeHex,
    roughness: 0.42,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.1
  });
  const yellowStripeMat = new THREE.MeshPhysicalMaterial({
    color: 0xeab308,
    roughness: 0.45,
    metalness: 0.0,
    clearcoat: 0.8,
    clearcoatRoughness: 0.15,
    envMapIntensity: 1.0
  });
  const redStripeMat = new THREE.MeshPhysicalMaterial({
    color: 0xdc2626,
    roughness: 0.45,
    clearcoat: 0.8,
    clearcoatRoughness: 0.15,
    envMapIntensity: 1.0
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    roughness: 0.75,
    metalness: 0.2,
    envMapIntensity: 0.6
  });
  // Chrome : haute métallicité, faible rugosité, reflets nets de l'env map
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.13,
    metalness: 1.0,
    envMapIntensity: 1.3
  });
  // Pas de `transmission` ici : Three.js redessinerait toute la scène une 2e fois par image
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.05,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    envMapIntensity: 1.2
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
  const cabFrontZ = isBongo ? zFront - 0.58 : zFront - 1.02;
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
    },
    {
      z: zFront - 0.06,
      halfWBot: botW * 0.95,
      halfWMid: halfW * 0.96,
      halfWTop: halfW * 0.93,
      yBot: floorY + 0.02,
      yMid: floorY + 0.42,
      yRoofEdge: hoodTipY + 0.04,
      yRoofCrown: hoodTipY + 0.06
    },
    {
      z: zFront,
      halfWBot: botW * 0.9,
      halfWMid: halfW * 0.91,
      halfWTop: halfW * 0.88,
      yBot: floorY + 0.05,
      yMid: floorY + 0.38,
      yRoofEdge: hoodTipY,
      yRoofCrown: hoodTipY + 0.02
    }
  ];
  const lowerHull = new THREE.Mesh(createLoftedBodyGeometry(lowerStations), bandMat);
  lowerHull.castShadow = true;
  lowerHull.receiveShadow = true;
  chassis.add(lowerHull);

  const hoodLen = zFront - (cabFrontZ + 0.4);
  const hoodSlope = Math.atan2(cowlY - (hoodTipY + 0.03), hoodLen);
  const hoodDeck = new THREE.Mesh(
    new THREE.BoxGeometry(bodyW * 0.92, 0.14, hoodLen + 0.06),
    whiteBodyMat
  );
  hoodDeck.position.set(0, (cowlY + hoodTipY) * 0.5 - 0.01, cabFrontZ + 0.4 + hoodLen * 0.5);
  hoodDeck.rotation.x = hoodSlope;
  hoodDeck.castShadow = true;
  chassis.add(hoodDeck);

  [-1, 1].forEach((side) => {
    [
      { mat: redStripeMat, offZ: -0.07 },
      { mat: yellowStripeMat, offZ: 0.0 },
      { mat: bandMat, offZ: 0.07 }
    ].forEach(({ mat, offZ }) => {
      const wingStripe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 0.055), mat);
      wingStripe.position.set(
        side * (halfW * 0.78),
        (cowlY + hoodTipY) * 0.5 + 0.058,
        cabFrontZ + 0.4 + hoodLen * 0.52 + offZ
      );
      wingStripe.rotation.x = hoodSlope;
      wingStripe.rotation.y = side * 0.55;
      chassis.add(wingStripe);
    });
  });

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
    const tex = createTaxiBrousseSideTexture(vehicle, line, side > 0);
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

  // Faces tournées vers l'habitacle : garniture plastique sombre (vue chauffeur), carrosserie
  // blanche dehors. Ordre des faces d'une BoxGeometry : +x, −x, +y, −y, +z, −z.
  const cabTrimMat = new THREE.MeshStandardMaterial({ color: 0x57565a, roughness: 0.85 });
  const pillarMats = (side: number) => [
    side < 0 ? cabTrimMat : whiteBodyMat,
    side > 0 ? cabTrimMat : whiteBodyMat,
    whiteBodyMat,
    whiteBodyMat,
    whiteBodyMat,
    cabTrimMat
  ];
  [-1, 1].forEach((side) => {
    const aPillar = new THREE.Mesh(new THREE.BoxGeometry(0.07, aPillarLen, 0.07), pillarMats(side));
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
      const isFront = pIdx === pillarZs.length - 1;
      const pWidth = pIdx === 0 ? 0.24 : isFront ? 0.06 : 0.11;
      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(isFront ? 0.06 : 0.1, winH + 0.06, pWidth),
        isFront ? pillarMats(side) : whiteBodyMat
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

  [-0.43, 0.43].forEach((rx) => {
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(0.74, winH * 0.72, 0.04),
      trimMat
    );
    frame.position.set(rx, waistY + winH * 0.52, zRear - 0.005);
    chassis.add(frame);

    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.64, winH * 0.62),
      glassMat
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
  const cabinFloor = new THREE.Mesh(
    new THREE.BoxGeometry(bodyW - 0.2, 0.08, bodyL - 0.9),
    interiorMat
  );
  cabinFloor.position.set(0, floorY + 0.14, -0.22);
  chassis.add(cabinFloor);

  const dashZ = wsBotZ - 0.18;
  const dash = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.24, 0.3, 0.44), trimMat);
  dash.position.set(0, waistY - 0.1, dashZ);
  chassis.add(dash);

  const dashTop = new THREE.Mesh(
    new THREE.BoxGeometry(bodyW - 0.2, 0.055, 0.48),
    new THREE.MeshStandardMaterial({ color: 0x292524, roughness: 0.82 })
  );
  dashTop.position.set(0, waistY + 0.065, dashZ - 0.015);
  chassis.add(dashTop);

  // Combiné d'instruments face au chauffeur : compteur de vitesse et compte-tours
  const cluster = new THREE.Group();
  cluster.position.set(0.46, waistY + 0.115, dashZ - 0.25);
  cluster.rotation.set(0.5, Math.PI, 0);
  cluster.scale.setScalar(0.88);
  cluster.add(new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.22, 0.04).translate(0, 0, -0.022), trimMat));
  cluster.add(
    new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.2), new THREE.MeshBasicMaterial({ map: createGaugeTexture() }))
  );
  const needleMat = new THREE.MeshBasicMaterial({ color: 0xff3b1f });
  const needles = [-0.105, 0.105].map((x) => {
    const needle = new THREE.Mesh(new THREE.PlaneGeometry(0.007, 0.075).translate(0, 0.028, 0), needleMat);
    needle.position.set(x, 0, 0.004);
    cluster.add(needle);
    return needle;
  });
  chassis.add(cluster);

  [-0.34, 0.0].forEach((offset) => {
    const vent = new THREE.Mesh(
      new THREE.BoxGeometry(0.19, 0.065, 0.025),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.58, metalness: 0.18 })
    );
    vent.position.set(offset, waistY + 0.09, dashZ - 0.235);
    chassis.add(vent);
    for (let slat = 0; slat < 3; slat++) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.006, 0.008), chromeMat);
      line.position.set(offset, waistY + 0.073 + slat * 0.016, dashZ - 0.251);
      chassis.add(line);
    }
  });
  const radio = new THREE.Mesh(
    new THREE.BoxGeometry(0.2, 0.07, 0.025),
    new THREE.MeshStandardMaterial({ color: 0x0c4a6e, emissive: 0x075985, emissiveIntensity: 0.45 })
  );
  radio.position.set(-0.47, waistY + 0.07, dashZ - 0.235);
  chassis.add(radio);

  const gloveBox = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.12, 0.025), interiorMat);
  gloveBox.position.set(-0.42, waistY - 0.15, dashZ - 0.235);
  chassis.add(gloveBox);
  const gloveHandle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.012, 0.012), chromeMat);
  gloveHandle.position.set(-0.42, waistY - 0.13, dashZ - 0.253);
  chassis.add(gloveHandle);

  // Volant inclinable côté conducteur (+X)
  const steeringWheel = new THREE.Group();
  steeringWheel.position.set(0.46, waistY + 0.1, dashZ - 0.42);
  steeringWheel.rotation.x = 0.62;
  steeringWheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.017, 10, 32), cabTrimMat));
  steeringWheel.add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.035, 16).rotateX(Math.PI / 2), cabTrimMat));
  // Branches vers le bas : le haut du volant laisse voir les compteurs
  for (let sp = -1; sp <= 1; sp++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.2, 0.016), cabTrimMat);
    const a = Math.PI + sp * 1.4;
    spoke.position.set(Math.sin(a) * 0.12, Math.cos(a) * 0.12, 0);
    spoke.rotation.z = -a;
    steeringWheel.add(spoke);
  }
  chassis.add(steeringWheel);

  const driverRigPosLocal = new THREE.Vector3(0.46, floorY + 0.22, dashZ - 0.87);
  const driverRig = createArticulatedPerson(12, true);
  driverRig.group.position.copy(driverRigPosLocal);
  chassis.add(driverRig.group);

  // Place the camera at the driver's head, behind the dashboard, so the wheel and hands are visible.
  const driverEyeLocal = new THREE.Vector3(
    driverRigPosLocal.x,
    driverRigPosLocal.y + 1.1,
    driverRigPosLocal.z + 0.02
  );

  // Main droite visible en vue première personne pour tenir bouteille ou cigarette
  const driverRightHand = new THREE.Mesh(
    new THREE.SphereGeometry(0.042, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0x7c5032, roughness: 0.72 })
  );
  driverRightHand.scale.set(0.88, 0.95, 1.18);
  driverRightHand.position.set(0, -0.325, 0.195);
  driverRig.rightArm.add(driverRightHand);

  // Accessoires placés au niveau de la main droite du chauffeur (y = -0.32, z = 0.21)
  const heldBeer = new THREE.Group();
  heldBeer.position.set(0, -0.31, 0.22);
  // Goulot ramené vers la bouche du chauffeur (le bras, lui, vient de la droite)
  heldBeer.rotation.z = -0.55;
  const beerBottle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.044, 0.17, 20),
    new THREE.MeshStandardMaterial({ color: 0x9a5b16, roughness: 0.28, metalness: 0.12 })
  );
  beerBottle.position.y = 0.02;
  const beerLabel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0445, 0.0445, 0.065, 20),
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.5 })
  );
  beerLabel.position.y = 0.015;
  const beerNeck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.028, 0.075, 14),
    new THREE.MeshStandardMaterial({ color: 0x9a5b16, roughness: 0.28 })
  );
  beerNeck.position.y = 0.14;
  heldBeer.add(beerBottle, beerLabel, beerNeck);
  heldBeer.visible = false;
  driverRig.rightArm.add(heldBeer);

  const heldToka = new THREE.Group();
  heldToka.position.set(0, -0.31, 0.22);
  heldToka.rotation.z = -0.55;
  const tokaBottle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.046, 0.056, 0.16, 20),
    new THREE.MeshStandardMaterial({
      color: 0xd97706,
      roughness: 0.22,
      transparent: true,
      opacity: 0.85
    })
  );
  tokaBottle.position.y = 0.015;
  const tokaNeck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.017, 0.03, 0.08, 14),
    new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.25 })
  );
  tokaNeck.position.y = 0.13;
  heldToka.add(tokaBottle, tokaNeck);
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

  const puffTex = createPuffTexture();
  const smokePuffs = Array.from({ length: 5 }, () => {
    const puff = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: 0xe7e5e4, opacity: 0, depthWrite: false }));
    puff.visible = false;
    chassis.add(puff);
    return puff;
  });
  const driverMouthLocal = new THREE.Vector3(0.46, 1.81, driverEyeLocal.z + 0.18);

  // Banquettes & 16 passagers articulés visibles à travers les vitres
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

      const pRig = createArticulatedPerson(seatSeed++ + cIdx * 3, true);
      pRig.group.position.set(sx, floorY + 0.24, sz);
      pRig.group.visible = false;
      chassis.add(pRig.group);
      seatedPassengers.push(pRig.group);
    });
  });

  // Receveur (Mpanampy)
  const grabPole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 1.45, 8),
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 })
  );
  grabPole.position.set(-halfW + 0.24, floorY + 0.9, 0.92);
  chassis.add(grabPole);

  const receveur = createArticulatedPerson(7, false);
  receveur.group.scale.setScalar(0.88);
  receveur.group.position.set(-halfW + 0.32, floorY + 0.18, 0.55);
  receveur.group.rotation.y = -Math.PI / 2;
  chassis.add(receveur.group);

  // --- D. VITRAGES, JOINTS CAOUTCHOUC & PARE-BRISE À BANDEAU BLEU ---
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
  const windshield = new THREE.Mesh(
    new THREE.PlaneGeometry(topW * 1.9, aPillarLen * 0.94),
    glassMat
  );
  windshield.position.set(0, wsMidY, wsMidZ);
  windshield.rotation.x = aPillarAngle;
  chassis.add(windshield);

  const wsTopRubber = new THREE.Mesh(new THREE.BoxGeometry(topW * 1.94, 0.045, 0.05), trimMat);
  wsTopRubber.position.set(0, wsTopY, wsTopZ + 0.01);
  const wsBotRubber = new THREE.Mesh(new THREE.BoxGeometry(halfW * 1.9, 0.045, 0.05), trimMat);
  wsBotRubber.position.set(0, wsBotY + 0.01, wsBotZ + 0.01);
  chassis.add(wsTopRubber, wsBotRubber);

  // Fanion malgache suspendu au pare-brise : il se balance avec le bus
  const pennant = new THREE.Group();
  pennant.position.set(0, wsTopY - 0.2, wsTopZ - 0.06);
  // Cordon réglé pour que le drapeau pende à hauteur des yeux, quel que soit le pavillon
  const cord = pennant.position.y - driverEyeLocal.y;
  ([
    [0xffffff, -0.035, 0, 0.035, 0.12],
    [0xd6202a, 0.0175, 0.03, 0.07, 0.06],
    [0x0f7a3d, 0.0175, -0.03, 0.07, 0.06]
  ] as const).forEach(([color, x, y, w, h]) => {
    const cloth = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.004), new THREE.MeshStandardMaterial({ color, roughness: 0.9 }));
    cloth.position.set(-x, y - cord - 0.06, 0);
    pennant.add(cloth);
  });
  pennant.add(new THREE.Mesh(new THREE.BoxGeometry(0.003, cord, 0.003).translate(0, -cord / 2, 0), trimMat));
  chassis.add(pennant);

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

  [-0.36, 0.36].forEach((wx) => {
    const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.025, 0.025), trimMat);
    wiper.position.set(wx, wsBotY + 0.06, wsBotZ + 0.025);
    wiper.rotation.z = 0.16;
    chassis.add(wiper);
  });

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

  // --- E. CALANDRE MERCEDES T1, PHARES, PARE-CHOCS & PASSAGES DE ROUES ---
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

  [-halfW * 0.68, halfW * 0.68].forEach((hx, idx) => {
    const sideSign = idx === 0 ? -1 : 1;
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.25, 0.06), trimMat);
    bezel.position.set(hx, grilleY, grilleZ - 0.005);
    chassis.add(bezel);

    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.21, 0.07), headlightMat);
    lamp.position.set(hx, grilleY, grilleZ + 0.008);
    chassis.add(lamp);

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

  [-1, 1].forEach((side) => {
    const topArm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.028, 0.028), trimMat);
    topArm.position.set(side * (halfW + 0.1), wsBotY + 0.34, wsBotZ - 0.14);
    const botArm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.028, 0.028), trimMat);
    botArm.position.set(side * (halfW + 0.1), wsBotY + 0.08, wsBotZ - 0.14);
    chassis.add(topArm, botArm);

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.32, 0.16), trimMat);
    housing.position.set(side * (halfW + 0.21), wsBotY + 0.21, wsBotZ - 0.14);
    chassis.add(housing);
  });

  const slidingDoor = new THREE.Group();
  slidingDoor.position.set(-halfW - 0.02, floorY + 0.88, 0.45);
  const doorLower = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.86, 1.12), bandMat);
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
    vehicle.stripeHex,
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

  [...wheelMeshes, steeringWheel, slidingDoor, ...seatedPassengers].forEach((part) => mergeRigid(part));
  mergeRigid(chassis, [
    cluster,
    pennant,
    steeringWheel,
    slidingDoor,
    driverRig.group,
    receveur.group,
    ...seatedPassengers,
    ...smokePuffs
  ]);

  return {
    root,
    chassis,
    wheelMeshes,
    frontSteerPivots,
    slidingDoor,
    steeringWheel,
    needles,
    pennant,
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
    trackWidth
  };
}

/**
 * Véhicules du trafic malgache : Taxi 2CV crème, Renault 4L crème ou de police (gyrophare à part) et Taxi-Brousse IA.
 */
export function buildMalagasyTrafficVehicle(type: '2cv' | '4l' | 'brousse' | 'police', seed: number): THREE.Group {
  // 6 variantes : 3 crèmes × 2 couleurs de bas de caisse
  const key = `${type}${seed % 6}`;
  let model = trafficModels.get(key);
  if (!model) trafficModels.set(key, (model = createTrafficModel(type, seed % 6)));
  return model.clone();
}

const trafficModels = new Map<string, THREE.Group>();

function createTrafficModel(type: '2cv' | '4l' | 'brousse' | 'police', seed: number): THREE.Group {
  const car = new THREE.Group();

  const creamColors = [0xf3ead8, 0xfaf0dc, 0xede2cb];
  const creamMat = new THREE.MeshStandardMaterial({
    color: type === 'police' ? 0xf8fafc : creamColors[seed % creamColors.length],
    roughness: 0.42,
    metalness: 0.08
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.85 });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.9,
    roughness: 0.2
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.15,
    metalness: 0.72,
    side: THREE.DoubleSide
  });
  // Pare-brise / lunette posés juste devant la tôle (le chanfrein l'épaissit de 4 à 5 cm)
  const endGlass = (w: number, h: number, y: number, z: number, tilt: number) => {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glassMat);
    pane.position.set(0, y, z);
    pane.rotation.x = tilt;
    car.add(pane);
  };
  // Vitre latérale découpée dans le profil (z, y), des deux côtés
  const sideGlass = (halfW: number, profile: [number, number][]) => {
    const geo = new THREE.ShapeGeometry(new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(z, y))));
    geo.rotateY(-Math.PI / 2);
    [-halfW, halfW].forEach((x) => {
      const pane = new THREE.Mesh(geo, glassMat);
      pane.position.x = x;
      car.add(pane);
    });
  };
  const taxiSignMat = new THREE.MeshBasicMaterial({ color: 0xe05a2b });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });

  if (type === '2cv') {
    const shape = new THREE.Shape();
    shape.moveTo(-1.7, 0.34);
    shape.lineTo(1.68, 0.34);
    shape.lineTo(1.74, 0.62);
    shape.quadraticCurveTo(1.45, 0.94, 0.78, 0.98);
    shape.lineTo(0.45, 1.42);
    shape.quadraticCurveTo(-0.2, 1.56, -0.95, 1.38);
    shape.quadraticCurveTo(-1.55, 1.05, -1.72, 0.56);
    shape.closePath();

    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 1.38,
      bevelEnabled: true,
      bevelThickness: 0.07,
      bevelSize: 0.05,
      bevelSegments: 2
    });
    bodyGeo.rotateY(-Math.PI / 2);
    bodyGeo.translate(0.69, 0, 0);
    const body = new THREE.Mesh(bodyGeo, creamMat);
    body.castShadow = true;
    car.add(body);

    [1.12, -1.1].forEach((fz) => {
      [-0.74, 0.74].forEach((fx) => {
        const fender = new THREE.Mesh(
          new THREE.CylinderGeometry(0.38, 0.38, 0.22, 14, 1, false, 0, Math.PI),
          creamMat
        );
        fender.rotation.z = Math.PI / 2;
        fender.position.set(fx, 0.42, fz);
        car.add(fender);
      });
    });

    const canvasTop = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.06, 1.45), trimMat);
    canvasTop.position.set(0, 1.51, -0.2);
    car.add(canvasTop);

    [-0.58, 0.58].forEach((hx) => {
      const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.04), chromeMat);
      stalk.position.set(hx * 0.85, 0.86, 1.38);
      car.add(stalk);

      const shell = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 10), chromeMat);
      shell.position.set(hx, 0.88, 1.38);
      car.add(shell);

      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 10), headMat);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(hx, 0.88, 1.44);
      car.add(lamp);
    });

    endGlass(1.18, 0.44, 1.24, 0.67, -0.64);
    endGlass(0.8, 0.3, 1.19, -1.37, 0.86);
    sideGlass(0.766, [[0.62, 1.02], [0.36, 1.36], [-0.15, 1.42], [-0.15, 1.02]]);
    sideGlass(0.766, [[-0.22, 1.02], [-0.22, 1.42], [-0.85, 1.32], [-1.2, 1.1], [-1.2, 1.02]]);

    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.16, 0.2), taxiSignMat);
    sign.position.set(0, 1.6, 0.35);
    car.add(sign);
  } else if (type !== 'brousse') {
    const shape = new THREE.Shape();
    shape.moveTo(-1.72, 0.35);
    shape.lineTo(1.74, 0.35);
    shape.lineTo(1.76, 0.78);
    shape.lineTo(0.76, 0.92);
    shape.lineTo(0.42, 1.44);
    shape.lineTo(-1.42, 1.42);
    shape.lineTo(-1.75, 0.72);
    shape.closePath();

    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 1.42,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.04,
      bevelSegments: 2
    });
    bodyGeo.rotateY(-Math.PI / 2);
    bodyGeo.translate(0.71, 0, 0);
    const body = new THREE.Mesh(bodyGeo, creamMat);
    body.castShadow = true;
    car.add(body);

    endGlass(1.24, 0.48, 1.21, 0.64, -0.58);
    endGlass(1.14, 0.38, 1.2, -1.585, 0.44);
    sideGlass(0.766, [[0.62, 0.98], [0.36, 1.37], [-0.12, 1.37], [-0.12, 0.98]]);
    sideGlass(0.766, [[-0.2, 0.98], [-0.2, 1.37], [-0.85, 1.37], [-0.85, 0.98]]);
    sideGlass(0.766, [[-0.93, 0.98], [-0.93, 1.37], [-1.36, 1.36], [-1.55, 0.98]]);

    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.24, 0.06), trimMat);
    grille.position.set(0, 0.62, 1.79);
    car.add(grille);

    [-0.52, 0.52].forEach((hx) => {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.08, 12), headMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(hx, 0.64, 1.8);
      car.add(hl);
    });

    if (type === 'police') {
      const band = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.24, 3.2), new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.45 }));
      band.position.set(0, 0.72, 0);
      car.add(band);
    } else {
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.18), taxiSignMat);
      sign.position.set(0, 1.54, 0.2);
      car.add(sign);
    }
  } else {
    const blueMat = new THREE.MeshStandardMaterial({
      color: seed % 2 === 0 ? 0x1d7ec2 : 0x2e8b57,
      roughness: 0.45
    });
    const shape = new THREE.Shape();
    shape.moveTo(-2.35, 0.45);
    shape.lineTo(2.25, 0.45);
    shape.lineTo(2.35, 1.12);
    shape.lineTo(1.75, 1.38);
    shape.lineTo(1.32, 2.38);
    shape.lineTo(-2.28, 2.38);
    shape.lineTo(-2.38, 2.15);
    shape.closePath();

    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 1.94,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.04,
      bevelSegments: 2
    });
    bodyGeo.rotateY(-Math.PI / 2);
    bodyGeo.translate(0.97, 0, 0);
    const body = new THREE.Mesh(bodyGeo, creamMat);
    body.castShadow = true;
    car.add(body);

    const lowerBand = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.56, 4.66), blueMat);
    lowerBand.position.set(0, 0.78, -0.02);
    car.add(lowerBand);

    const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.18, 4.82), trimMat);
    bumper.position.set(0, 0.48, -0.02);
    car.add(bumper);

    endGlass(1.76, 0.76, 1.9, 1.59, -0.406);

    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.2, 0.06), trimMat);
    grille.position.set(0, 0.94, 2.36);
    car.add(grille);

    [-1.03, 1.03].forEach((sx) => {
      const sideWin = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.68), glassMat);
      sideWin.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
      sideWin.position.set(sx, 1.82, -0.35);
      car.add(sideWin);
    });

    const rearWin = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.65), glassMat);
    rearWin.rotation.y = Math.PI;
    rearWin.position.set(0, 1.82, -2.39);
    car.add(rearWin);

    const luggage = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.32, 1.5, 6, 10),
      new THREE.MeshStandardMaterial({ color: 0xe6dcc8, roughness: 0.9 })
    );
    luggage.rotation.x = Math.PI / 2;
    luggage.scale.set(1.85, 1.0, 0.68);
    luggage.position.set(0, 2.58, -0.35);
    car.add(luggage);

    [-0.72, 0.72].forEach((hx) => {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.08), headMat);
      hl.position.set(hx, 0.94, 2.34);
      car.add(hl);
    });
  }

  const zBack = type === 'brousse' ? -2.41 : -1.78;
  [-0.64, 0.64].forEach((tx) => {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 0.06), tailMat);
    tl.position.set(tx, 0.74, zBack);
    car.add(tl);
  });

  const wr = type === 'brousse' ? 0.35 : 0.28;
  const wx = type === 'brousse' ? 0.94 : 0.74;
  const wz = type === 'brousse' ? 1.4 : 1.08;
  [
    [wx, wz],
    [-wx, wz],
    [wx, -wz],
    [-wx, -wz]
  ].forEach(([x, z], idx) => {
    const w = createSculptedWheel(wr, 0.19, type === 'brousse' && idx >= 2);
    w.position.set(x, wr, z);
    car.add(w);
  });

  mergeRigid(car);
  return car;
}
