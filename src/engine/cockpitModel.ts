import * as THREE from 'three';

/**
 * Cockpit du Taxi-Brousse (style Mercedes-Benz T1 207D / 307D / 310D),
 * construit autour de la position réelle du conducteur.
 *
 * Repère local du châssis :
 *   +X = gauche de l'écran, +Y = haut, +Z = avant du véhicule.
 */

export interface CockpitParams {
  bodyW: number;
  halfW: number;
  floorY: number;
  waistY: number;
  roofY: number;
  /** Base du pare-brise (y et z) */
  wsBotY: number;
  wsBotZ: number;
  cabFrontZ: number;
  zRear: number;
  /** Position du conducteur (x) et de l'œil (y, z) */
  driverX: number;
  eyeY: number;
  eyeZ: number;
  interiorMat: THREE.Material;
  trimMat: THREE.Material;
  glassMat: THREE.Material;
}

export interface CockpitArms {
  left: THREE.Group;
  right: THREE.Group;
}

export interface CockpitModel {
  group: THREE.Group;
  steeringWheel: THREE.Group;
  wheelHands: THREE.Group;
  leftHand: THREE.Group;
  rightHand: THREE.Group;
  leftWheelAnchor: THREE.Object3D;
  rightWheelAnchor: THREE.Object3D;
  arms: CockpitArms;
  ignitionKey: THREE.Group;
  keyPivot: THREE.Group;
  chokeKnob: THREE.Group;
  gearLever: THREE.Group;
  gearKnob: THREE.Object3D;
  handbrakeLever: THREE.Group;
  handbrakeArm: THREE.Group;
  handbrakeGrip: THREE.Object3D;
  headlightStalk: THREE.Group;
  wiperStalk: THREE.Group;
  headlightLamp: THREE.Mesh;
  updateOdometer: (totalKm: number) => void;
  controls: THREE.Object3D[];
  needles: {
    speed: THREE.Object3D;
    tach: THREE.Object3D;
    fuel: THREE.Object3D;
    temp: THREE.Object3D;
  };
  chargeLight: THREE.Mesh;
  wipers: THREE.Group[];
}

const UP = new THREE.Vector3(0, 1, 0);

/* ------------------------------------------------------------------ */
/* Textures procédurales                                              */
/* ------------------------------------------------------------------ */

function createGrainTexture(scale = 3.2, seed = 7): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  let s = seed;
  const rand = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  for (let i = 0; i < size * size; i++) {
    const v = 115 + Math.floor(rand() * 62);
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(scale, scale);
  tex.anisotropy = 4;
  return tex;
}

interface GaugeOptions {
  max: number;
  majorStep: number;
  minorPerMajor: number;
  label: string;
  unit: string;
  redlineFrom?: number;
  accent?: string;
}

/** Cadran Mercedes T1 classique : fond noir mat, graduations blanches nettes. */
export function createGaugeTexture(opts: GaugeOptions): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c * 0.85, 10, c, c, c);
  grad.addColorStop(0, '#232528');
  grad.addColorStop(0.75, '#141517');
  grad.addColorStop(1, '#0c0d0e');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, c - 2, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(205,210,215,0.45)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(c, c, c - 5, 0, Math.PI * 2);
  ctx.stroke();

  const startDeg = 225;
  const sweepDeg = 270;
  const angleAt = (fraction: number) => {
    const a = ((startDeg - fraction * sweepDeg) * Math.PI) / 180;
    return { x: Math.cos(a), y: -Math.sin(a) };
  };

  if (opts.redlineFrom !== undefined) {
    const f0 = opts.redlineFrom / opts.max;
    ctx.strokeStyle = '#d43428';
    ctx.lineWidth = 10;
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) {
      const f = f0 + (1 - f0) * (i / 24);
      const v = angleAt(f);
      const r = c - 19;
      const x = c + v.x * r;
      const y = c + v.y * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  const accent = opts.accent ?? '#f5f6f7';
  const totalMinor = Math.round(opts.max / opts.majorStep) * opts.minorPerMajor;
  for (let i = 0; i <= totalMinor; i++) {
    const f = i / totalMinor;
    const isMajor = i % opts.minorPerMajor === 0;
    const v = angleAt(f);
    const outer = c - 15;
    const inner = outer - (isMajor ? 18 : 9);
    ctx.strokeStyle = isMajor ? accent : 'rgba(235,238,242,0.58)';
    ctx.lineWidth = isMajor ? 4 : 2;
    ctx.beginPath();
    ctx.moveTo(c + v.x * outer, c + v.y * outer);
    ctx.lineTo(c + v.x * inner, c + v.y * inner);
    ctx.stroke();

    if (isMajor) {
      const value = (opts.max * i) / totalMinor;
      const tv = angleAt(f);
      const rText = c - 49;
      ctx.save();
      ctx.translate(c + tv.x * rText, c + tv.y * rText);
      ctx.fillStyle = accent;
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.round(value)), 0, 0);
      ctx.restore();
    }
  }

  ctx.fillStyle = 'rgba(235,238,242,0.72)';
  ctx.font = 'bold 14px system-ui, sans-serif';
  ctx.fillText(opts.label, c, c + 60);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Cadran auxiliaire avec repères nets (Carburant / Température). */
function createAuxGaugeTexture(labels: [string, string, string], title: string): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  ctx.fillStyle = '#131517';
  ctx.beginPath();
  ctx.arc(c, c, c - 2, 0, Math.PI * 2);
  ctx.fill();

  const angles = [225, 90, -45];
  for (let i = 0; i <= 8; i++) {
    const deg = 225 - (i / 8) * 270;
    const rad = (deg * Math.PI) / 180;
    const r0 = c - 10;
    const r1 = r0 - (i % 4 === 0 ? 10 : 5);
    ctx.strokeStyle = i === 7 ? '#ef4444' : '#e5e7eb';
    ctx.lineWidth = i % 4 === 0 ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(rad) * r0, c - Math.sin(rad) * r0);
    ctx.lineTo(c + Math.cos(rad) * r1, c - Math.sin(rad) * r1);
    ctx.stroke();
  }
  ctx.fillStyle = '#f3f4f6';
  ctx.font = 'bold 14px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  angles.forEach((deg, idx) => {
    const rad = (deg * Math.PI) / 180;
    ctx.fillText(labels[idx], c + Math.cos(rad) * 32, c - Math.sin(rad) * 32);
  });
  ctx.fillStyle = 'rgba(229,231,235,0.7)';
  ctx.font = 'bold 11px system-ui, sans-serif';
  ctx.fillText(title, c, c + 36);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ------------------------------------------------------------------ */
/* Utilitaires géométriques                                           */
/* ------------------------------------------------------------------ */

function addBone(
  parent: THREE.Object3D,
  from: THREE.Vector3,
  to: THREE.Vector3,
  radius: number,
  mat: THREE.Material
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = Math.max(0.001, dir.length());
  const geo = new THREE.CapsuleGeometry(radius, len, 4, 10);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(from).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function roundedBox(
  w: number,
  h: number,
  d: number,
  radius: number,
  mat: THREE.Material
): THREE.Mesh {
  const r = Math.min(radius, w * 0.45, h * 0.45, d * 0.45);
  const shape = new THREE.Shape();
  const x0 = -w / 2 + r;
  const x1 = w / 2 - r;
  const y0 = -h / 2 + r;
  const y1 = h / 2 - r;
  shape.moveTo(x0, -h / 2);
  shape.lineTo(x1, -h / 2);
  shape.quadraticCurveTo(w / 2, -h / 2, w / 2, y0);
  shape.lineTo(w / 2, y1);
  shape.quadraticCurveTo(w / 2, h / 2, x1, h / 2);
  shape.lineTo(x0, h / 2);
  shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, y1);
  shape.lineTo(-w / 2, y0);
  shape.quadraticCurveTo(-w / 2, -h / 2, x0, -h / 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, d - r),
    bevelEnabled: true,
    bevelSize: r * 0.8,
    bevelThickness: r * 0.8,
    bevelSegments: 2,
    curveSegments: 5
  });
  geo.translate(0, 0, -(d - r) / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/* ------------------------------------------------------------------ */
/* Mains et Bras articulés                                            */
/* ------------------------------------------------------------------ */

/**
 * Main humaine anatomiquement alignée sur la jante du volant :
 *   - Origine (0,0,0) : centre du tube de jante.
 *   - +Y : radial vers l'extérieur du volant (côté poignet et avant-bras).
 *   - +Z : vers le conducteur (dos de la main face caméra).
 *   - mirror * +X : tangent vers le haut (12h, côté pouce & index).
 */
function buildHand(
  skinMat: THREE.Material,
  watchStrapMat: THREE.Material,
  watchCaseMat: THREE.Material,
  watchDialMat: THREE.Material,
  mirror: number
): THREE.Group {
  const hand = new THREE.Group();
  hand.name = mirror === 1 ? 'leftHand' : 'rightHand';

  const rimTube = 0.0155;
  const rho = rimTube + 0.0068;

  // Point exact de jonction avec l'avant-bras (côté extérieur-bas-conducteur)
  const wristPos = new THREE.Vector3(-0.022 * mirror, 0.064, 0.040);
  const wristNode = new THREE.Group();
  wristNode.name = 'wristNode';
  wristNode.position.copy(wristPos);
  hand.add(wristNode);
  hand.userData.wristNode = wristNode;

  // Poignet relié au métacarpe
  const palmBase = new THREE.Vector3(-0.006 * mirror, 0.040, 0.026);
  addBone(hand, wristPos, palmBase, 0.0205, skinMat);
  const wristBall = new THREE.Mesh(new THREE.SphereGeometry(0.0205, 12, 9), skinMat);
  wristBall.position.copy(wristPos);
  hand.add(wristBall);

  // Dos de la main lisse et galbé (face au conducteur +Z)
  const palm = roundedBox(0.062, 0.052, 0.020, 0.009, skinMat);
  palm.position.set(-0.002 * mirror, 0.028, 0.021);
  palm.rotation.set(0.38, -0.14 * mirror, 0.22 * mirror);
  hand.add(palm);

  // Coussinet thénar vers la base du pouce
  addBone(
    hand,
    new THREE.Vector3(0.004 * mirror, 0.048, 0.029),
    new THREE.Vector3(0.024 * mirror, 0.018, 0.020),
    0.0138,
    skinMat
  );

  // Montre au poignet gauche uniquement
  if (mirror === 1) {
    const wristAxis = new THREE.Vector3().subVectors(palmBase, wristPos).normalize();
    const watchPos = new THREE.Vector3().lerpVectors(wristPos, palmBase, 0.36);

    const watchStrap = new THREE.Mesh(
      new THREE.TorusGeometry(0.0215, 0.0036, 6, 18),
      watchStrapMat
    );
    watchStrap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), wristAxis);
    watchStrap.position.copy(watchPos);
    hand.add(watchStrap);

    const watchCase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0105, 0.0105, 0.005, 14),
      watchCaseMat
    );
    watchCase.rotation.x = Math.PI / 2 - 0.32;
    watchCase.position.copy(watchPos).add(new THREE.Vector3(0, 0.008, 0.018));
    hand.add(watchCase);

    const watchDial = new THREE.Mesh(new THREE.CircleGeometry(0.0086, 14), watchDialMat);
    watchDial.rotation.x = -0.32;
    watchDial.position.copy(watchPos).add(new THREE.Vector3(0, 0.009, 0.0215));
    hand.add(watchDial);
  }

  // 4 doigts (index en haut côté +X*mirror, auriculaire en bas) enroulés sur l'avant (-Z) de la jante
  const fingerSpecs = [
    { x: 0.0225, r: 0.0074 },
    { x: 0.0075, r: 0.0072 },
    { x: -0.0075, r: 0.0067 },
    { x: -0.0215, r: 0.0059 }
  ];
  const curlAngles = [-0.30, 0.62, 1.52, 2.38];

  fingerSpecs.forEach(({ x: fx, r }) => {
    const x = fx * mirror;
    const pts = [
      new THREE.Vector3(x * 0.92, 0.021, 0.014),
      ...curlAngles.map((a) => new THREE.Vector3(x, Math.cos(a) * rho, -Math.sin(a) * rho))
    ];
    for (let i = 0; i < pts.length - 1; i++) {
      const rad = r * (1 - i * 0.09);
      addBone(hand, pts[i], pts[i + 1], rad, skinMat);
      if (i > 0 && i < pts.length - 1) {
        const j = new THREE.Mesh(new THREE.SphereGeometry(rad * 0.96, 8, 6), skinMat);
        j.position.copy(pts[i]);
        hand.add(j);
      }
    }
  });

  // Pouce posé naturellement le long du bord intérieur/conducteur vers 12h
  const thumbBase = new THREE.Vector3(0.024 * mirror, 0.018, 0.020);
  const thumbMid = new THREE.Vector3(0.034 * mirror, -0.004, 0.019);
  const thumbTip = new THREE.Vector3(0.041 * mirror, -0.020, 0.009);
  addBone(hand, thumbBase, thumbMid, 0.0098, skinMat);
  addBone(hand, thumbMid, thumbTip, 0.0080, skinMat);
  const tJ = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), skinMat);
  tJ.position.copy(thumbMid);
  hand.add(tJ);

  return hand;
}

/**
 * Bras complet (Épaule -> Coude -> Avant-bras -> Poignet).
 */
function buildArmGroup(
  skinMat: THREE.Material,
  shirtMat: THREE.Material,
  cuffMat: THREE.Material
): THREE.Group {
  const group = new THREE.Group();

  // Bras supérieur (manche de chemise, longueur unitaire 1.0 le long de +Y)
  const upperArm = new THREE.Group();
  const upperGeo = new THREE.CylinderGeometry(0.036, 0.044, 1.0, 14);
  upperGeo.translate(0, 0.5, 0);
  const upperMesh = new THREE.Mesh(upperGeo, shirtMat);
  upperMesh.castShadow = true;
  upperArm.add(upperMesh);

  const cuffRing = new THREE.Mesh(new THREE.TorusGeometry(0.037, 0.0055, 8, 16), cuffMat);
  cuffRing.rotation.x = Math.PI / 2;
  cuffRing.position.y = 0.94;
  upperArm.add(cuffRing);

  const shoulderCap = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), shirtMat);
  upperArm.add(shoulderCap);
  group.add(upperArm);

  // Coude
  const elbowJoint = new THREE.Mesh(new THREE.SphereGeometry(0.033, 12, 10), skinMat);
  elbowJoint.castShadow = true;
  group.add(elbowJoint);

  // Avant-bras nu fuselé vers le poignet (longueur unitaire 1.0 le long de +Y)
  const forearm = new THREE.Group();
  const foreGeo = new THREE.CylinderGeometry(0.0205, 0.031, 1.0, 14);
  foreGeo.translate(0, 0.5, 0);
  const foreMesh = new THREE.Mesh(foreGeo, skinMat);
  foreMesh.castShadow = true;
  forearm.add(foreMesh);
  group.add(forearm);

  // Articulation du poignet
  const wristJoint = new THREE.Mesh(new THREE.SphereGeometry(0.0205, 10, 8), skinMat);
  wristJoint.castShadow = true;
  group.add(wristJoint);

  group.userData.upperArm = upperArm;
  group.userData.elbowJoint = elbowJoint;
  group.userData.forearm = forearm;
  group.userData.wristJoint = wristJoint;
  return group;
}

/* ------------------------------------------------------------------ */
/* Construction du cockpit Mercedes-Benz T1 (207D / 307D)             */
/* ------------------------------------------------------------------ */

export function buildCockpitModel(p: CockpitParams): CockpitModel {
  const group = new THREE.Group();
  group.name = 'cockpit';

  const grain = createGrainTexture();

  // Palette fidèle à la photo 2 (Mercedes T1 gris ardoise/clair + noir grainé + tôle blanche)
  const dashGreyMat = new THREE.MeshStandardMaterial({
    color: 0x82878d,
    roughness: 0.72,
    metalness: 0.05,
    bumpMap: grain,
    bumpScale: 0.002
  });
  const dashMidGreyMat = new THREE.MeshStandardMaterial({
    color: 0x676c72,
    roughness: 0.78,
    metalness: 0.04,
    bumpMap: grain,
    bumpScale: 0.0018
  });
  const dashDarkGreyMat = new THREE.MeshStandardMaterial({
    color: 0x45494e,
    roughness: 0.82,
    metalness: 0.05
  });
  const dashRecessMat = new THREE.MeshStandardMaterial({
    color: 0x242629,
    roughness: 0.68,
    metalness: 0.1
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: 0x1a1c1f,
    roughness: 0.62,
    metalness: 0.08,
    bumpMap: grain,
    bumpScale: 0.0024
  });
  const blackPlasticMat = new THREE.MeshStandardMaterial({
    color: 0x141517,
    roughness: 0.56,
    metalness: 0.12
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe6eaee,
    metalness: 0.94,
    roughness: 0.16
  });
  const chromeDarkMat = new THREE.MeshStandardMaterial({
    color: 0x9aa1a8,
    metalness: 0.82,
    roughness: 0.3
  });
  const cabPaintMat = new THREE.MeshStandardMaterial({
    color: 0xe8eaed,
    roughness: 0.45,
    metalness: 0.08
  });

  // Matériaux du conducteur
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xa9764f,
    roughness: 0.56,
    metalness: 0.02
  });
  const shirtMat = new THREE.MeshStandardMaterial({
    color: 0x2f4858,
    roughness: 0.86,
    metalness: 0.03
  });
  const cuffMat = new THREE.MeshStandardMaterial({
    color: 0x3b586b,
    roughness: 0.82
  });
  const watchStrapMat = new THREE.MeshStandardMaterial({
    color: 0x1b1917,
    roughness: 0.8
  });
  const watchCaseMat = chromeMat;
  const watchDialMat = new THREE.MeshStandardMaterial({
    color: 0xf1ede4,
    roughness: 0.4
  });

  /* ---------------------------------------------------------------- */
  /* A. COQUE INTÉRIEURE & MONTANTS BLANCS                            */
  /* ---------------------------------------------------------------- */
  const innerHalf = p.halfW - 0.035;
  const doorCardMat = new THREE.MeshStandardMaterial({
    color: 0x585c61,
    roughness: 0.88
  });
  const headlinerMat = new THREE.MeshStandardMaterial({ color: 0xc2c5c9, roughness: 0.92 });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x242628, roughness: 0.94 });

  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(p.bodyW - 0.12, 0.06, p.wsBotZ - p.zRear - 0.1),
    floorMat
  );
  floor.position.set(0, p.floorY + 0.13, (p.wsBotZ + p.zRear) * 0.5 - 0.05);
  floor.receiveShadow = true;
  group.add(floor);

  // Contre-portes & montants de pare-brise blancs (comme sur la photo 2 côté gauche)
  [-1, 1].forEach((side) => {
    const cardLength = p.wsBotZ - p.zRear - 0.12;
    const card = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, p.waistY - p.floorY + 0.14, cardLength),
      doorCardMat
    );
    card.position.set(
      side * innerHalf,
      (p.waistY + p.floorY) * 0.5 - 0.02,
      (p.wsBotZ - 0.1 + p.zRear) * 0.5
    );
    group.add(card);

    // Cadre métallique blanc de portière + joint noir + poignée/charnière gauche
    const doorFrame = new THREE.Mesh(
      new THREE.BoxGeometry(0.045, 0.55, 0.06),
      cabPaintMat
    );
    doorFrame.position.set(side * (innerHalf - 0.02), p.waistY + 0.24, p.wsBotZ - 0.36);
    doorFrame.rotation.x = 0.24;
    group.add(doorFrame);

    const doorSeal = new THREE.Mesh(
      new THREE.BoxGeometry(0.025, 0.55, 0.025),
      blackPlasticMat
    );
    doorSeal.position.set(side * (innerHalf - 0.04), p.waistY + 0.24, p.wsBotZ - 0.33);
    doorSeal.rotation.x = 0.24;
    group.add(doorSeal);

    const armrest = roundedBox(0.08, 0.06, 0.38, 0.018, dashDarkGreyMat);
    armrest.position.set(side * (innerHalf - 0.06), p.waistY - 0.26, p.cabFrontZ - 0.7);
    group.add(armrest);
  });

  const headliner = new THREE.Mesh(
    new THREE.BoxGeometry(p.bodyW - 0.14, 0.05, p.cabFrontZ - p.zRear - 0.15),
    headlinerMat
  );
  headliner.position.set(0, p.roofY - 0.10, (p.cabFrontZ + p.zRear) * 0.5);
  group.add(headliner);

  const firewall = new THREE.Mesh(
    new THREE.BoxGeometry(p.bodyW - 0.1, p.wsBotY - p.floorY + 0.05, 0.05),
    dashDarkGreyMat
  );
  firewall.position.set(0, (p.wsBotY + p.floorY) * 0.5, p.wsBotZ - 0.08);
  group.add(firewall);

  const rearTrim = new THREE.Mesh(
    new THREE.BoxGeometry(p.bodyW - 0.14, 1.3, 0.04),
    doorCardMat
  );
  rearTrim.position.set(0, p.floorY + 0.85, p.zRear + 0.12);
  group.add(rearTrim);

  const headerTrim = new THREE.Mesh(
    new THREE.BoxGeometry(p.bodyW - 0.16, 0.16, 0.12),
    headlinerMat
  );
  headerTrim.position.set(0, p.roofY - 0.16, p.cabFrontZ + 0.10);
  group.add(headerTrim);

  /* ---------------------------------------------------------------- */
  /* B. TABLEAU DE BORD GRIS MERCEDES T1 (AVANCÉ POUR DÉGAGER VOLANT)  */
  /* ---------------------------------------------------------------- */
  const dashTopY = p.waistY - 0.08;
  const dashFrontZ = p.wsBotZ - 0.04;
  const dashBackZ = dashFrontZ - 0.28;
  const dashFaceZ = dashFrontZ - 0.24;
  const dashBottomY = p.floorY + 0.34;

  // Planche supérieure grise moulée (reste bien devant le volant)
  const dashTop = roundedBox(innerHalf * 2, 0.055, 0.30, 0.02, dashGreyMat);
  dashTop.position.set(0, dashTopY, (dashFrontZ + dashBackZ) * 0.5 + 0.01);
  group.add(dashTop);

  // Casquette / bandeau supérieur droit-devant côté passager
  const rightBrow = roundedBox(0.95, 0.07, 0.14, 0.018, dashGreyMat);
  rightBrow.position.set(p.driverX - 0.64, dashTopY + 0.022, dashFrontZ - 0.07);
  group.add(rightBrow);

  // Face avant grise du tableau de bord
  const dashFace = roundedBox(innerHalf * 2, dashTopY - dashBottomY + 0.04, 0.09, 0.022, dashGreyMat);
  dashFace.position.set(0, (dashTopY + dashBottomY) * 0.5, dashFaceZ);
  group.add(dashFace);

  // Jupe inférieure qui ferme totalement le dessous du tableau (pas de vue sur la route en bas)
  const lowerSkirt = roundedBox(innerHalf * 2 - 0.04, 0.28, 0.10, 0.02, dashDarkGreyMat);
  lowerSkirt.position.set(0, p.floorY + 0.24, dashFrontZ - 0.08);
  group.add(lowerSkirt);

  // Niche centrale en retrait (chauffage + autoradio)
  const centerBayW = 0.72;
  const centerBayX = p.driverX - 0.54;
  const centerBayTop = roundedBox(centerBayW, 0.12, 0.035, 0.012, dashMidGreyMat);
  centerBayTop.position.set(centerBayX, dashTopY - 0.05, dashFaceZ - 0.035);
  group.add(centerBayTop);

  // Bandeau horizontal nervuré gris sous la commande de chauffage (autoradio)
  const ribbedBand = roundedBox(centerBayW + 0.06, 0.11, 0.045, 0.012, dashMidGreyMat);
  ribbedBand.position.set(centerBayX, dashTopY - 0.165, dashFaceZ - 0.025);
  group.add(ribbedBand);
  for (let rib = 0; rib < 3; rib++) {
    const line = new THREE.Mesh(
      new THREE.BoxGeometry(centerBayW, 0.006, 0.01),
      dashDarkGreyMat
    );
    line.position.set(centerBayX, dashTopY - 0.135 - rib * 0.028, dashFaceZ - 0.050);
    group.add(line);
  }

  // Boîtier de commande ventilation/chauffage (carré noir à curseurs horizontaux)
  const heaterX = p.driverX - 0.45;
  const heaterY = dashTopY - 0.03;
  const heaterZ = dashFaceZ - 0.045;
  const heaterBox = roundedBox(0.145, 0.092, 0.032, 0.008, blackPlasticMat);
  heaterBox.position.set(heaterX, heaterY, heaterZ);
  group.add(heaterBox);
  const heaterInner = new THREE.Mesh(
    new THREE.BoxGeometry(0.118, 0.068, 0.014),
    dashRecessMat
  );
  heaterInner.position.set(heaterX, heaterY, heaterZ - 0.014);
  group.add(heaterInner);
  [-0.018, 0.004, 0.022].forEach((sy, sIdx) => {
    const slot = new THREE.Mesh(
      new THREE.BoxGeometry(0.088, 0.006, 0.008),
      blackPlasticMat
    );
    slot.position.set(heaterX, heaterY + sy, heaterZ - 0.021);
    group.add(slot);
    const knob = new THREE.Mesh(
      new THREE.BoxGeometry(0.018, 0.013, 0.014),
      chromeDarkMat
    );
    knob.position.set(heaterX + (sIdx === 1 ? 0.02 : -0.018), heaterY + sy, heaterZ - 0.025);
    group.add(knob);
  });

  // Autoradio cassette rétro encastré dans le bandeau nervuré
  const radioX = p.driverX - 0.47;
  const radioY = dashTopY - 0.165;
  const radioZ = dashFaceZ - 0.048;
  const radio = roundedBox(0.195, 0.062, 0.028, 0.006, blackPlasticMat);
  radio.position.set(radioX, radioY, radioZ);
  group.add(radio);
  const cassetteSlot = new THREE.Mesh(
    new THREE.BoxGeometry(0.088, 0.018, 0.008),
    dashDarkGreyMat
  );
  cassetteSlot.position.set(radioX - 0.01, radioY + 0.008, radioZ - 0.014);
  group.add(cassetteSlot);
  const radioDial = new THREE.Mesh(
    new THREE.PlaneGeometry(0.075, 0.013),
    new THREE.MeshBasicMaterial({ color: 0xcbd5e1 })
  );
  radioDial.rotation.y = Math.PI;
  radioDial.position.set(radioX - 0.01, radioY - 0.014, radioZ - 0.0155);
  group.add(radioDial);
  [-0.075, 0.075].forEach((kx) => {
    const knob = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.011, 0.012, 10),
      chromeDarkMat
    );
    knob.rotation.x = Math.PI / 2;
    knob.position.set(radioX + kx, radioY, radioZ - 0.016);
    group.add(knob);
  });

  // Gros capot moteur intérieur ("doghouse" gris moulé au centre)
  const doghouseX = p.driverX - 0.46;
  const doghouseTop = roundedBox(0.38, 0.14, 0.34, 0.035, dashGreyMat);
  doghouseTop.position.set(doghouseX, p.floorY + 0.46, dashFrontZ - 0.25);
  doghouseTop.rotation.x = 0.14;
  group.add(doghouseTop);

  const doghouseTray = roundedBox(0.24, 0.025, 0.16, 0.01, dashMidGreyMat);
  doghouseTray.position.set(doghouseX, p.floorY + 0.525, dashFrontZ - 0.25);
  doghouseTray.rotation.x = 0.14;
  group.add(doghouseTray);

  const doghouseBody = roundedBox(0.42, 0.38, 0.38, 0.04, dashMidGreyMat);
  doghouseBody.position.set(doghouseX, p.floorY + 0.25, dashFrontZ - 0.26);
  group.add(doghouseBody);

  // Aérateur rond tout à gauche
  const leftVentX = p.driverX + 0.34;
  const leftVentY = dashTopY - 0.03;
  const leftVentZ = dashFaceZ - 0.045;
  const leftVentRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.036, 0.007, 8, 22),
    blackPlasticMat
  );
  leftVentRing.position.set(leftVentX, leftVentY, leftVentZ);
  group.add(leftVentRing);
  const leftVentCore = new THREE.Mesh(
    new THREE.CircleGeometry(0.033, 20),
    dashRecessMat
  );
  leftVentCore.rotation.y = Math.PI;
  leftVentCore.position.set(leftVentX, leftVentY, leftVentZ + 0.002);
  group.add(leftVentCore);
  for (let s = -1; s <= 1; s++) {
    const vane = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.004, 0.006), chromeDarkMat);
    vane.position.set(leftVentX, leftVentY + s * 0.012, leftVentZ - 0.003);
    group.add(vane);
  }

  // Boîte à gants à droite
  const gloveBox = roundedBox(0.42, 0.14, 0.03, 0.015, dashMidGreyMat);
  gloveBox.position.set(p.driverX - 0.92, dashTopY - 0.15, dashFaceZ - 0.03);
  group.add(gloveBox);

  // Pédales visibles sous le volant
  [-0.08, 0.01, 0.10].forEach((px, pIdx) => {
    const pedalArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.14, 0.012),
      blackPlasticMat
    );
    pedalArm.position.set(p.driverX + px, p.floorY + 0.36, dashFaceZ - 0.08);
    pedalArm.rotation.x = 0.25;
    group.add(pedalArm);
    const pad = roundedBox(
      pIdx === 2 ? 0.032 : 0.048,
      pIdx === 2 ? 0.075 : 0.055,
      0.015,
      0.006,
      blackPlasticMat
    );
    pad.position.set(p.driverX + px, p.floorY + 0.30, dashFaceZ - 0.10);
    pad.rotation.x = -0.35;
    group.add(pad);
  });

  /* ---------------------------------------------------------------- */
  /* C. COMBINÉ D'INSTRUMENTS MERCEDES T1 + COMPTEUR KILOMÉTRIQUE RÉEL*/
  /* ---------------------------------------------------------------- */
  const clusterX = p.driverX;
  const clusterY = dashTopY + 0.135;
  const clusterZ = dashFrontZ - 0.14;
  const clusterTilt = -0.20;

  const cluster = new THREE.Group();
  cluster.position.set(clusterX, clusterY, clusterZ);
  cluster.rotation.y = Math.PI;
  cluster.rotation.x = -clusterTilt;
  group.add(cluster);

  const clusterHousing = roundedBox(0.48, 0.21, 0.11, 0.022, dashGreyMat);
  cluster.add(clusterHousing);

  const clusterHood = roundedBox(0.49, 0.032, 0.14, 0.014, dashMidGreyMat);
  clusterHood.position.set(0, 0.105, 0.018);
  cluster.add(clusterHood);

  // Fond encastré reculé (z = 0.050 -> max 0.0636) pour ne JAMAIS masquer les cadrans à faceZ = 0.072 !
  const facePlate = roundedBox(0.44, 0.17, 0.018, 0.012, dashDarkGreyMat);
  facePlate.position.set(0, -0.004, 0.050);
  cluster.add(facePlate);

  const faceZ = 0.072;
  const speedTex = createGaugeTexture({
    max: 140,
    majorStep: 20,
    minorPerMajor: 5,
    label: 'km/h',
    unit: 'VITESSE'
  });
  const tachTex = createGaugeTexture({
    max: 6,
    majorStep: 1,
    minorPerMajor: 4,
    label: 'x1000',
    unit: 'TR/MIN',
    redlineFrom: 4.0
  });
  const fuelTex = createAuxGaugeTexture(['R', '1/2', '1/1'], 'GASOIL');
  const tempTex = createAuxGaugeTexture(['40', '80', '120'], '°C');

  const makeDial = (
    x: number,
    y: number,
    radius: number,
    tex: THREE.Texture,
    initialFraction = 0.1
  ): { needle: THREE.Object3D } => {
    const dialGroup = new THREE.Group();
    dialGroup.position.set(x, y, 0);
    cluster.add(dialGroup);

    const faceMat = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0xffffff,
      roughness: 0.55,
      emissive: 0xffffff,
      emissiveMap: tex,
      emissiveIntensity: 0.18
    });

    const dial = new THREE.Mesh(new THREE.CircleGeometry(radius, 40), faceMat);
    dial.position.z = faceZ;
    dialGroup.add(dial);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(radius, radius * 0.075, 8, 36),
      blackPlasticMat
    );
    rim.position.set(0, 0, faceZ + 0.002);
    dialGroup.add(rim);

    const innerChrome = new THREE.Mesh(
      new THREE.TorusGeometry(radius * 0.94, 0.0018, 6, 36),
      chromeDarkMat
    );
    innerChrome.position.set(0, 0, faceZ + 0.003);
    dialGroup.add(innerChrome);

    const pivot = new THREE.Group();
    pivot.position.set(0, 0, faceZ + 0.007);
    const needleMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xd97706,
      emissiveIntensity: 0.3,
      roughness: 0.35
    });
    const needle = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.0024, radius * 0.065), radius * 0.82, 0.002),
      needleMat
    );
    needle.position.y = radius * 0.32;
    pivot.add(needle);

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.12, radius * 0.14, 0.005, 12),
      blackPlasticMat
    );
    cap.rotation.x = Math.PI / 2;
    pivot.add(cap);
    pivot.rotation.z = (135 - initialFraction * 270) * (Math.PI / 180);
    dialGroup.add(pivot);

    return { needle: pivot };
  };

  const speedDial = makeDial(0.0, 0.004, 0.064, speedTex, 0.0);
  const fuelGauge = makeDial(-0.155, 0.022, 0.028, fuelTex, 0.78);
  const tachDial = makeDial(0.155, 0.032, 0.027, tachTex, 0.0);
  const tempGauge = makeDial(0.155, -0.034, 0.026, tempTex, 0.28);

  // Tableau kilométrique dynamique (rouleaux mécaniques blancs + dixième rouge sur fond noir)
  const odoCanvas = document.createElement('canvas');
  odoCanvas.width = 256;
  odoCanvas.height = 64;
  const odoCtx = odoCanvas.getContext('2d')!;
  const odoTex = new THREE.CanvasTexture(odoCanvas);
  odoTex.colorSpace = THREE.SRGBColorSpace;
  odoTex.anisotropy = 4;

  let lastOdoTenths = -1;
  const updateOdometer = (totalKm: number) => {
    const tenthsTotal = Math.max(0, Math.floor(totalKm * 10));
    if (tenthsTotal === lastOdoTenths) return;
    lastOdoTenths = tenthsTotal;

    const wholeStr = String(Math.floor(tenthsTotal / 10)).padStart(6, '0').slice(-6);
    const tenthStr = String(tenthsTotal % 10);

    odoCtx.fillStyle = '#07080a';
    odoCtx.fillRect(0, 0, 256, 64);
    odoCtx.strokeStyle = '#6b7280';
    odoCtx.lineWidth = 3;
    odoCtx.strokeRect(2, 2, 252, 60);

    const cellW = 35;
    for (let d = 0; d < 7; d++) {
      const x = 6 + d * cellW;
      const isTenth = d === 6;
      odoCtx.fillStyle = isTenth ? '#7f1d1d' : '#111317';
      odoCtx.fillRect(x, 6, cellW - 3, 52);
      odoCtx.strokeStyle = '#272a30';
      odoCtx.lineWidth = 1.5;
      odoCtx.strokeRect(x, 6, cellW - 3, 52);

      odoCtx.fillStyle = '#f9fafb';
      odoCtx.font = 'bold 34px "JetBrains Mono", monospace';
      odoCtx.textAlign = 'center';
      odoCtx.textBaseline = 'middle';
      odoCtx.fillText(isTenth ? tenthStr : wholeStr[d], x + (cellW - 3) * 0.5, 34);
    }
    odoTex.needsUpdate = true;
  };
  updateOdometer(142850.0);

  const odoMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.048, 0.013),
    new THREE.MeshBasicMaterial({ map: odoTex })
  );
  odoMesh.position.set(0.0, -0.016, faceZ + 0.0025);
  cluster.add(odoMesh);

  // Rangées de voyants rectangulaires colorés (incl. témoin charge & témoin phares)
  const warningLights: THREE.Mesh[] = [];
  const leftLampSpecs: [number, number, number][] = [
    [-0.098, 0.036, 0x2563eb], // voyant phares bleu (headlightLamp)
    [-0.098, 0.012, 0xeab308],
    [-0.098, -0.012, 0x16a34a],
    [-0.078, 0.036, 0xf59e0b],
    [-0.078, 0.012, 0xe5e7eb]
  ];
  const rightLampSpecs: [number, number, number][] = [
    [0.078, 0.036, 0xdc2626], // voyant charge/batterie (chargeLight)
    [0.078, 0.012, 0xdc2626],
    [0.078, -0.012, 0xea580c],
    [0.098, 0.036, 0xdc2626],
    [0.098, 0.012, 0xf59e0b]
  ];
  [...rightLampSpecs, ...leftLampSpecs].forEach(([x, y, col], idx) => {
    const mat = new THREE.MeshStandardMaterial({
      color: col,
      emissive: col,
      emissiveIntensity: idx === 0 ? 1.1 : idx === 5 ? 0.0 : 0.45,
      roughness: 0.35
    });
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.015, 0.004), mat);
    lamp.position.set(x, y, faceZ);
    cluster.add(lamp);
    warningLights.push(lamp);
  });
  const headlightLamp = warningLights[5];

  /* ---------------------------------------------------------------- */
  /* D. VOLANT MERCEDES T1 + COMMODOS FONCTIONNELS (PHARES & ESSUIE)  */
  /* ---------------------------------------------------------------- */
  const wheelX = p.driverX;
  const wheelY = p.eyeY - 0.19;
  const wheelZ = p.eyeZ + 0.56;
  const wheelTilt = -0.34;
  const rimRadius = 0.210;
  const rimTube = 0.0155;

  const steeringWheel = new THREE.Group();
  steeringWheel.position.set(wheelX, wheelY, wheelZ);
  steeringWheel.rotation.x = wheelTilt;
  group.add(steeringWheel);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(rimRadius, rimTube, 16, 60), wheelMat);
  rim.castShadow = true;
  steeringWheel.add(rim);

  [-1, 1].forEach((side) => {
    const angle = side > 0 ? Math.PI + 0.19 : -0.19;
    const spoke = roundedBox(0.16, 0.036, 0.018, 0.009, wheelMat);
    spoke.position.set(Math.cos(angle) * 0.122, Math.sin(angle) * 0.122, 0.002);
    spoke.rotation.z = angle;
    steeringWheel.add(spoke);
  });

  const hubPad = roundedBox(0.118, 0.078, 0.032, 0.014, wheelMat);
  hubPad.position.set(0, -0.004, -0.006);
  steeringWheel.add(hubPad);

  const hubCylinder = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.054, 0.04, 20),
    wheelMat
  );
  hubCylinder.rotation.x = Math.PI / 2;
  hubCylinder.position.z = 0.016;
  steeringWheel.add(hubCylinder);

  const emblemBack = new THREE.Mesh(new THREE.CircleGeometry(0.025, 24), blackPlasticMat);
  emblemBack.rotation.y = Math.PI;
  emblemBack.position.set(0, -0.002, -0.0235);
  steeringWheel.add(emblemBack);

  const emblemRing = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0025, 8, 28), chromeMat);
  emblemRing.position.set(0, -0.002, -0.0245);
  steeringWheel.add(emblemRing);

  [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].forEach((a) => {
    const ray = new THREE.Mesh(new THREE.BoxGeometry(0.0038, 0.021, 0.0025), chromeMat);
    ray.position.set(Math.sin(a) * 0.010, -0.002 + Math.cos(a) * 0.010, -0.025);
    ray.rotation.z = -a;
    steeringWheel.add(ray);
  });

  // Colonne de direction (rejoint la face avant du tableau de bord sans traverser)
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.030, 0.50, 12),
    blackPlasticMat
  );
  column.rotation.x = -0.97;
  column.position.set(wheelX, wheelY - 0.14, wheelZ + 0.21);
  group.add(column);

  const columnShroud = roundedBox(0.076, 0.054, 0.11, 0.016, blackPlasticMat);
  columnShroud.position.set(wheelX, wheelY - 0.03, wheelZ + 0.075);
  columnShroud.rotation.x = 0.2;
  group.add(columnShroud);

  // Helper zone cliquable 100% invisible (aucun halo gris)
  const addHitZone = (
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    radius = 0.08
  ) => {
    const zone = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 8, 6),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true, opacity: 0 })
    );
    zone.position.set(x, y, z);
    parent.add(zone);
  };

  // Levier gauche : PHARES / CLIGNOTANTS (cliquable + touche L)
  const headlightStalk = new THREE.Group();
  headlightStalk.position.set(wheelX + 0.04, wheelY - 0.015, wheelZ + 0.055);
  headlightStalk.userData.cockpitControl = 'headlights';
  const hlStem = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.135, 8), blackPlasticMat);
  hlStem.rotation.z = Math.PI / 2;
  hlStem.position.x = 0.068;
  headlightStalk.add(hlStem);
  const hlPaddle = roundedBox(0.038, 0.020, 0.016, 0.006, blackPlasticMat);
  hlPaddle.position.x = 0.138;
  headlightStalk.add(hlPaddle);
  const hlIcon = new THREE.Mesh(
    new THREE.CircleGeometry(0.005, 10),
    new THREE.MeshBasicMaterial({ color: 0xf8fafc })
  );
  hlIcon.rotation.y = Math.PI;
  hlIcon.position.set(0.14, 0, -0.009);
  headlightStalk.add(hlIcon);
  addHitZone(headlightStalk, 0.11, 0, 0, 0.065);
  group.add(headlightStalk);

  // Levier droit : ESSUIE-GLACES (cliquable + touche K)
  const wiperStalk = new THREE.Group();
  wiperStalk.position.set(wheelX - 0.04, wheelY - 0.015, wheelZ + 0.055);
  wiperStalk.userData.cockpitControl = 'wipers';
  const wpStem = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.135, 8), blackPlasticMat);
  wpStem.rotation.z = Math.PI / 2;
  wpStem.position.x = -0.068;
  wiperStalk.add(wpStem);
  const wpPaddle = roundedBox(0.038, 0.020, 0.016, 0.006, blackPlasticMat);
  wpPaddle.position.x = -0.138;
  wiperStalk.add(wpPaddle);
  const wpIcon = new THREE.Mesh(
    new THREE.CircleGeometry(0.005, 10),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  );
  wpIcon.rotation.y = Math.PI;
  wpIcon.position.set(-0.14, 0, -0.009);
  wiperStalk.add(wpIcon);
  addHitZone(wiperStalk, -0.11, 0, 0, 0.065);
  group.add(wiperStalk);

  /* ---------------------------------------------------------------- */
  /* E. MAINS ET BRAS ARTICULÉS (9h25 et 2h35, dos face conducteur)   */
  /* ---------------------------------------------------------------- */
  const wheelHands = new THREE.Group();
  steeringWheel.add(wheelHands);

  const leftWheelAnchor = new THREE.Group();
  const rightWheelAnchor = new THREE.Group();

  const buildBasis = (theta: number) => {
    const yAxis = new THREE.Vector3(Math.cos(theta), Math.sin(theta), 0);
    const zAxis = new THREE.Vector3(0, 0, -1);
    const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
    return new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  };

  const leftTheta = 0.22;
  leftWheelAnchor.quaternion.setFromRotationMatrix(buildBasis(leftTheta));
  leftWheelAnchor.position.set(
    Math.cos(leftTheta) * rimRadius,
    Math.sin(leftTheta) * rimRadius,
    0
  );
  wheelHands.add(leftWheelAnchor);

  const rightTheta = Math.PI - 0.22;
  rightWheelAnchor.quaternion.setFromRotationMatrix(buildBasis(rightTheta));
  rightWheelAnchor.position.set(
    Math.cos(rightTheta) * rimRadius,
    Math.sin(rightTheta) * rimRadius,
    0
  );
  wheelHands.add(rightWheelAnchor);

  // Les deux mains sont placées dans `group` pour suivre le volant ET les leviers/commandes
  const leftHand = buildHand(skinMat, watchStrapMat, watchCaseMat, watchDialMat, 1);
  group.add(leftHand);

  const rightHand = buildHand(skinMat, watchStrapMat, watchCaseMat, watchDialMat, -1);
  group.add(rightHand);

  const leftArm = buildArmGroup(skinMat, shirtMat, cuffMat);
  leftArm.userData.hand = leftHand;
  group.add(leftArm);

  const rightArm = buildArmGroup(skinMat, shirtMat, cuffMat);
  rightArm.userData.hand = rightHand;
  group.add(rightArm);

  const arms = { left: leftArm, right: rightArm };

  /* ---------------------------------------------------------------- */
  /* F. ORGANES INTERACTIFS (Emplacement clé, Starter, Vitesses, FM)  */
  /* ---------------------------------------------------------------- */

  // 1. Neiman / Emplacement de la clé bien visible sur le tableau à droite du volant
  const ignitionKey = new THREE.Group();
  ignitionKey.position.set(wheelX - 0.25, dashTopY - 0.035, dashFaceZ - 0.052);
  ignitionKey.userData.cockpitControl = 'ignition';

  const ignitionPlate = roundedBox(0.068, 0.072, 0.018, 0.012, blackPlasticMat);
  ignitionKey.add(ignitionPlate);

  // Collerette chrome + fente de serrure visible
  const ignitionBarrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.025, 0.028, 16),
    chromeDarkMat
  );
  ignitionBarrel.rotation.x = Math.PI / 2;
  ignitionBarrel.position.z = -0.015;
  ignitionKey.add(ignitionBarrel);

  const ignitionRing = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.004, 8, 18), chromeMat);
  ignitionRing.position.z = -0.030;
  ignitionKey.add(ignitionRing);

  const keyholeFace = new THREE.Mesh(
    new THREE.CircleGeometry(0.018, 16),
    new THREE.MeshStandardMaterial({ color: 0xbec5cc, metalness: 0.7, roughness: 0.3 })
  );
  keyholeFace.rotation.y = Math.PI;
  keyholeFace.position.z = -0.0305;
  ignitionKey.add(keyholeFace);

  const keyholeSlot = new THREE.Mesh(
    new THREE.BoxGeometry(0.004, 0.016, 0.004),
    blackPlasticMat
  );
  keyholeSlot.position.z = -0.0315;
  ignitionKey.add(keyholeSlot);

  const keyPivot = new THREE.Group();
  keyPivot.position.z = -0.032;
  const keyBlade = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.015, 0.032), chromeMat);
  keyBlade.position.z = -0.014;
  keyPivot.add(keyBlade);

  const keyHead = roundedBox(0.038, 0.022, 0.009, 0.005, blackPlasticMat);
  keyHead.position.z = -0.034;
  keyPivot.add(keyHead);

  ignitionKey.add(keyPivot);
  addHitZone(ignitionKey, 0, 0, -0.03, 0.075);
  group.add(ignitionKey);

  // 2. Tirette de starter juste sous le Neiman
  const chokeKnob = new THREE.Group();
  chokeKnob.position.set(wheelX - 0.25, dashTopY - 0.14, dashFaceZ - 0.052);
  chokeKnob.userData.cockpitControl = 'choke';
  chokeKnob.userData.restZ = chokeKnob.position.z;

  const chokePlate = roundedBox(0.054, 0.054, 0.016, 0.01, blackPlasticMat);
  chokeKnob.add(chokePlate);

  const chokeRod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.068, 6), chromeMat);
  chokeRod.rotation.x = Math.PI / 2;
  chokeRod.position.z = -0.035;
  chokeKnob.add(chokeRod);

  const chokeGrip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.021, 0.023, 0.030, 14),
    blackPlasticMat
  );
  chokeGrip.rotation.x = Math.PI / 2;
  chokeGrip.position.z = -0.072;
  chokeKnob.add(chokeGrip);

  const chokeFace = new THREE.Mesh(new THREE.CircleGeometry(0.013, 16), chromeDarkMat);
  chokeFace.rotation.y = Math.PI;
  chokeFace.position.z = -0.088;
  chokeKnob.add(chokeFace);

  addHitZone(chokeKnob, 0, 0, -0.075, 0.07);
  group.add(chokeKnob);

  // 3. Levier de vitesses au plancher (bien dégagé devant le tableau raccourci)
  const gearLever = new THREE.Group();
  gearLever.position.set(p.driverX - 0.22, p.floorY + 0.34, dashFrontZ - 0.36);
  gearLever.userData.cockpitControl = 'gear';

  const gearBoot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.038, 0.078, 0.09, 14),
    blackPlasticMat
  );
  gearBoot.position.y = -0.08;
  gearLever.add(gearBoot);

  const gearShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.013, 0.38, 8), chromeMat);
  gearShaft.position.y = 0.19;
  gearLever.add(gearShaft);

  const gearKnob = new THREE.Mesh(new THREE.SphereGeometry(0.032, 14, 10), blackPlasticMat);
  gearKnob.scale.y = 0.92;
  gearKnob.position.y = 0.39;
  gearLever.add(gearKnob);

  const gearCap = new THREE.Mesh(new THREE.CircleGeometry(0.011, 12), chromeDarkMat);
  gearCap.rotation.x = -Math.PI / 2;
  gearCap.position.y = 0.42;
  gearLever.add(gearCap);

  addHitZone(gearLever, 0, 0.36, 0, 0.085);
  addHitZone(gearLever, 0, 0.18, 0, 0.07);
  group.add(gearLever);

  // 4. Frein à main à droite du siège conducteur
  const handbrakeLever = new THREE.Group();
  handbrakeLever.position.set(p.driverX - 0.15, p.floorY + 0.22, p.eyeZ + 0.12);
  handbrakeLever.userData.cockpitControl = 'handbrake';

  const handbrakeBase = roundedBox(0.08, 0.07, 0.16, 0.018, blackPlasticMat);
  handbrakeLever.add(handbrakeBase);

  const handbrakeArm = new THREE.Group();
  handbrakeArm.position.set(0, 0.03, 0);

  const handbrakeRod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.010, 0.26, 8),
    chromeDarkMat
  );
  handbrakeRod.position.y = 0.13;
  handbrakeArm.add(handbrakeRod);

  const handbrakeGrip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.019, 0.021, 0.11, 12),
    wheelMat
  );
  handbrakeGrip.position.y = 0.26;
  handbrakeArm.add(handbrakeGrip);

  const handbrakeButton = new THREE.Mesh(
    new THREE.CylinderGeometry(0.009, 0.009, 0.016, 8),
    chromeMat
  );
  handbrakeButton.position.y = 0.32;
  handbrakeArm.add(handbrakeButton);

  addHitZone(handbrakeArm, 0, 0.26, 0, 0.085);
  handbrakeLever.add(handbrakeArm);
  group.add(handbrakeLever);

  return {
    group,
    steeringWheel,
    wheelHands,
    leftHand,
    rightHand,
    leftWheelAnchor,
    rightWheelAnchor,
    arms,
    ignitionKey,
    keyPivot,
    chokeKnob,
    gearLever,
    gearKnob,
    handbrakeLever,
    handbrakeArm,
    handbrakeGrip,
    headlightStalk,
    wiperStalk,
    headlightLamp,
    updateOdometer,
    controls: [ignitionKey, chokeKnob, gearLever, handbrakeLever, headlightStalk, wiperStalk],
    needles: {
      speed: speedDial.needle,
      tach: tachDial.needle,
      fuel: fuelGauge.needle,
      temp: tempGauge.needle
    },
    chargeLight: warningLights[0],
    wipers: []
  };
}

/* ------------------------------------------------------------------ */
/* Essuie-glaces (profil bas façon Mercedes T1 photo 2)               */
/* ------------------------------------------------------------------ */

export function buildWipers(
  count: number,
  width: number,
  baseY: number,
  baseZ: number,
  tilt: number
): THREE.Group[] {
  const pivots: THREE.Group[] = [];
  const armMat = new THREE.MeshStandardMaterial({
    color: 0x161719,
    metalness: 0.55,
    roughness: 0.45
  });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.9 });

  for (let i = 0; i < count; i++) {
    const pivot = new THREE.Group();
    // Balai 0 (passager) à -0.28*W, balai 1 (conducteur) près du centre (+0.03*W)
    // afin que sa course balaie juste devant les yeux du chauffeur (driverX ~ 0.46) !
    const pivotX = count === 2 ? (i === 0 ? -width * 0.28 : width * 0.03) : 0;
    pivot.position.set(pivotX, baseY, baseZ);
    pivot.rotation.x = tilt;

    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.012, 0.015), armMat);
    arm.position.x = 0.20;
    pivot.add(arm);

    const elbow = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.009, 0.012), armMat);
    elbow.position.set(0.39, 0.004, -0.01);
    pivot.add(elbow);

    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.014, 0.018), rubberMat);
    blade.position.set(0.32, -0.003, 0.006);
    blade.rotation.z = -0.04;
    pivot.add(blade);

    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.025, 10), armMat);
    pin.rotation.x = Math.PI / 2;
    pivot.add(pin);

    pivots.push(pivot);
  }
  return pivots;
}

/* ------------------------------------------------------------------ */
/* Mise à jour des bras articulés (Cinématique inverse à 2 os)        */
/* ------------------------------------------------------------------ */

const _wristWorld = new THREE.Vector3();
const _W = new THREE.Vector3();
const _S = new THREE.Vector3();
const _E = new THREE.Vector3();
const _R = new THREE.Vector3();
const _u = new THREE.Vector3();
const _P = new THREE.Vector3();
const _v = new THREE.Vector3();
const _dir1 = new THREE.Vector3();
const _dir2 = new THREE.Vector3();

/**
 * Calcule l'IK à 2 segments (Épaule -> Coude -> Poignet) pour chaque bras visible.
 * Si une cible dépasse la portée maximale lors d'un braquage serré, c'est l'épaule
 * qui accompagne le mouvement vers l'avant afin que le poignet reste toujours soudé.
 */
export function updateCockpitArms(
  arms: { left: THREE.Group; right: THREE.Group },
  _steeringWheel: THREE.Object3D,
  chassis: THREE.Object3D,
  driverX: number,
  eyeY: number,
  eyeZ: number
): void {
  const armList = [arms.left, arms.right];

  armList.forEach((arm, i) => {
    if (!arm || !arm.visible) return;

    const hand = arm.userData.hand as THREE.Object3D | undefined;
    const wristNode = hand?.userData.wristNode as THREE.Object3D | undefined;
    if (!wristNode) return;

    wristNode.getWorldPosition(_wristWorld);
    chassis.worldToLocal(_wristWorld);
    _W.copy(_wristWorld);

    // Épaule placée légèrement derrière et sous la caméra pour dégager la vue du tableau de bord
    const side = i === 0 ? 1 : -1;
    _S.set(driverX + side * 0.24, eyeY - 0.44, eyeZ - 0.04);

    const L1 = 0.36;
    const L2 = 0.38;
    const maxReach = L1 + L2 - 0.004;

    _R.subVectors(_W, _S);
    const D = _R.length();
    if (D < 0.01) return;

    _u.copy(_R).divideScalar(D);
    let effD = D;
    if (effD > maxReach) {
      effD = maxReach;
      _S.copy(_W).addScaledVector(_u, -effD);
    } else if (effD < Math.abs(L1 - L2) + 0.02) {
      effD = Math.abs(L1 - L2) + 0.02;
    }

    let cosAlpha = (L1 * L1 + effD * effD - L2 * L2) / (2 * L1 * effD);
    cosAlpha = Math.max(-1, Math.min(1, cosAlpha));
    const d1 = L1 * cosAlpha;
    const h = Math.sqrt(Math.max(0, L1 * L1 - d1 * d1));

    // Coudes fléchis vers l'extérieur et le bas
    _P.set(side * 0.62, -0.78, 0.05).normalize();
    const dot = _P.dot(_u);
    _v.copy(_P).addScaledVector(_u, -dot);
    if (_v.lengthSq() < 1e-6) {
      _v.set(side, 0, 0);
    } else {
      _v.normalize();
    }

    _E.copy(_S).addScaledVector(_u, d1).addScaledVector(_v, h);

    const upperArm = arm.userData.upperArm as THREE.Group | undefined;
    if (upperArm) {
      _dir1.subVectors(_E, _S);
      const len1 = _dir1.length();
      if (len1 > 1e-4) {
        upperArm.position.copy(_S);
        upperArm.quaternion.setFromUnitVectors(UP, _dir1.normalize());
        upperArm.scale.set(1, len1, 1);
      }
    }

    const elbowJoint = arm.userData.elbowJoint as THREE.Object3D | undefined;
    if (elbowJoint) {
      elbowJoint.position.copy(_E);
    }

    const forearm = arm.userData.forearm as THREE.Group | undefined;
    if (forearm) {
      _dir2.subVectors(_W, _E);
      const len2 = _dir2.length();
      if (len2 > 1e-4) {
        forearm.position.copy(_E);
        forearm.quaternion.setFromUnitVectors(UP, _dir2.normalize());
        forearm.scale.set(1, len2, 1);
      }
    }

    const wristJoint = arm.userData.wristJoint as THREE.Object3D | undefined;
    if (wristJoint) {
      wristJoint.position.copy(_W);
    }
  });
}
