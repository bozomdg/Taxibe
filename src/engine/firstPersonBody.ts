/**
 * Corps du chauffeur en vue subjective (à pied, façon My Summer Car) : mains et avant-bras
 * collés à la caméra, torse et jambes qu'on voit en baissant les yeux, jet de pipi et flaque.
 * Gestes : 'finger' (doigt d'honneur, aussi au volant) et 'pee' (à pied).
 */
import * as THREE from 'three';

export type Gesture = 'none' | 'finger' | 'pee';

/** Mêmes teintes que le chauffeur du cockpit (cockpitModel.ts). */
const SKIN = 0xa9764f;
const SHIRT = 0x2f4858;
const TROUSERS = 0x2a2b30;
const SHOES = 0x1b1714;
const PEE = 0xe8c64a;
const DROPS = 70;

interface Finger {
  base: THREE.Group;
  mid: THREE.Group;
}

interface Arm {
  root: THREE.Group;
  fingers: Finger[];
  thumb: THREE.Group;
  /** pose courante (lissée) */
  pos: THREE.Vector3;
  rot: THREE.Euler;
}

export interface FirstPersonBody {
  /** suit la caméra : la main droite du doigt d'honneur */
  view: THREE.Group;
  /** posé aux pieds du chauffeur : torse, bras ballants et jambes, vus en baissant les yeux */
  body: THREE.Group;
  right: Arm;
  /** épaules des bras ballants [gauche, droite] */
  arms: [THREE.Group, THREE.Group];
  legs: [THREE.Group, THREE.Group];
  stream: THREE.InstancedMesh;
  puddle: THREE.Mesh;
  puddleMat: THREE.MeshStandardMaterial;
  /** 0 → 1 : doigt levé */
  fingerBlend: number;
  puddleAge: number;
}

const capsule = (r: number, len: number, mat: THREE.Material, parent: THREE.Object3D, y: number) => {
  const geo = new THREE.CapsuleGeometry(r, len, 4, 10);
  geo.translate(0, len / 2 + r * 0.6, 0);
  const m = new THREE.Mesh(geo, mat);
  m.position.y = y;
  parent.add(m);
  return m;
};

/**
 * Main droite (mirror 1) ou gauche (-1), origine au poignet : doigts vers +Y,
 * paume vers +Z (vers le chauffeur quand la main est levée devant lui).
 */
function buildArm(skin: THREE.Material, sleeve: THREE.Material, mirror: 1 | -1): Arm {
  const root = new THREE.Group();
  // avant-bras, du poignet vers le coude (hors champ)
  const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.3, 4, 12), skin);
  fore.position.y = -0.17;
  root.add(fore);
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.04, 0.12, 14), sleeve);
  cuff.position.y = -0.34;
  root.add(cuff);
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.088, 0.03), skin);
  palm.position.y = 0.046;
  palm.scale.set(1, 1, 1);
  root.add(palm);
  const fingers: Finger[] = [];
  // index, majeur, annulaire, auriculaire (le pouce est côté +x pour la main droite)
  const fx = [0.028, 0.009, -0.01, -0.028];
  const len = [0.04, 0.046, 0.042, 0.033];
  fx.forEach((x, i) => {
    const base = new THREE.Group();
    base.position.set(x * mirror, 0.09, 0);
    root.add(base);
    capsule(0.0088, len[i] * 0.55, skin, base, 0);
    const mid = new THREE.Group();
    mid.position.y = len[i] * 0.55 + 0.009;
    base.add(mid);
    capsule(0.0082, len[i] * 0.45, skin, mid, 0);
    fingers.push({ base, mid });
  });
  const thumb = new THREE.Group();
  thumb.position.set(0.04 * mirror, 0.025, 0.006);
  thumb.rotation.z = -0.7 * mirror;
  root.add(thumb);
  capsule(0.0105, 0.045, skin, thumb, 0);
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = false;
  });
  root.userData.mirror = mirror;
  return { root, fingers, thumb, pos: new THREE.Vector3(0.18, -0.8, -0.4), rot: new THREE.Euler() };
}

/** Crée le corps et l'ajoute à la scène (invisible tant qu'on est au volant). */
export function createFirstPersonBody(scene: THREE.Scene): FirstPersonBody {
  const skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.56, metalness: 0.02 });
  const shirt = new THREE.MeshStandardMaterial({ color: SHIRT, roughness: 0.86 });
  const trousers = new THREE.MeshStandardMaterial({ color: TROUSERS, roughness: 0.9 });
  const shoes = new THREE.MeshStandardMaterial({ color: SHOES, roughness: 0.55 });

  const view = new THREE.Group();
  const right = buildArm(skin, shirt, 1);
  view.add(right.root);
  view.visible = false;

  const body = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.3, 6, 16), shirt);
  torso.scale.set(1.05, 1, 0.68);
  torso.position.set(0, 1.0, -0.04);
  body.add(torso);
  const hips = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.155, 0.16, 16), trousers);
  hips.scale.z = 0.75;
  hips.position.set(0, 0.86, -0.01);
  body.add(hips);
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.168, 0.168, 0.035, 16), shoes);
  belt.scale.z = 0.76;
  belt.position.set(0, 0.94, -0.01);
  body.add(belt);
  const legs = [-1, 1].map((side) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.09, 0.86, 0.01);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.66, 4, 12), trousers);
    leg.position.y = -0.4;
    hip.add(leg);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.075, 0.27), shoes);
    shoe.position.set(0, -0.82, 0.07);
    hip.add(shoe);
    body.add(hip);
    return hip;
  }) as [THREE.Group, THREE.Group];
  // bras ballants : épaule → coude → main (moufle simple), pivot à l'épaule
  const arms = [-1, 1].map((side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.25, 1.33, -0.04);
    shoulder.rotation.z = side * 0.08;
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.24, 4, 10), shirt);
    upper.position.y = -0.15;
    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.24, 4, 10), skin);
    fore.position.y = -0.43;
    const hand = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.06, 4, 10), skin);
    hand.scale.set(0.75, 1, 1.25);
    hand.position.y = -0.62;
    shoulder.add(upper, fore, hand);
    body.add(shoulder);
    return shoulder;
  }) as [THREE.Group, THREE.Group];
  body.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true;
  });
  body.visible = false;

  const peeMat = new THREE.MeshStandardMaterial({
    color: PEE,
    roughness: 0.15,
    transparent: true,
    opacity: 0.85,
    emissive: PEE,
    emissiveIntensity: 0.15
  });
  // gouttes étirées le long du jet (axe Y de la goutte orienté sur la vitesse)
  const stream = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.009, 0.05, 2, 6), peeMat, DROPS);
  stream.frustumCulled = false;
  stream.visible = false;

  const puddleMat = new THREE.MeshStandardMaterial({
    color: 0xc9a43a,
    roughness: 0.05,
    metalness: 0.2,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2
  });
  // contour irrégulier : rayon bruité par quelques sinus
  const puddleGeo = new THREE.CircleGeometry(1, 40);
  const pos = puddleGeo.attributes.position;
  for (let i = 1; i < pos.count; i++) {
    const a = Math.atan2(pos.getY(i), pos.getX(i));
    const r = 1 + 0.22 * Math.sin(a * 3 + 1) + 0.12 * Math.sin(a * 5 + 2.3) + 0.06 * Math.sin(a * 9);
    pos.setXY(i, Math.cos(a) * r * 1.25, Math.sin(a) * r * 0.85);
  }
  const puddle = new THREE.Mesh(puddleGeo, puddleMat);
  puddle.rotation.x = -Math.PI / 2;
  puddle.scale.setScalar(0.01);
  puddle.visible = false;

  scene.add(view, body, stream, puddle);
  return { view, body, right, arms, legs, stream, puddle, puddleMat, fingerBlend: 0, puddleAge: 0 };
}

export interface BodyFrame {
  camera: THREE.Camera;
  onFoot: boolean;
  /** vue chauffeur au volant : seul le doigt d'honneur s'y montre */
  cockpitCam: boolean;
  x: number;
  z: number;
  yaw: number;
  bob: number;
  moving: boolean;
  gesture: Gesture;
  dt: number;
  /** secondes */
  time: number;
  groundAt: (z: number) => number;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _v = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _target = new THREE.Vector3();
const _targetRot = new THREE.Euler();
const _tq = new THREE.Quaternion();
const _cq = new THREE.Quaternion();

/** Courbe les doigts : 0 main ouverte, 1 poing. `middle` : le majeur reste tendu. */
function curl(arm: Arm, amount: number, middle: boolean): void {
  arm.fingers.forEach((f, i) => {
    const a = middle && i === 1 ? 0.04 : amount;
    f.base.rotation.x = a * 1.55;
    f.mid.rotation.x = a * 1.7;
  });
  arm.thumb.rotation.x = amount * 0.6;
  arm.thumb.rotation.z = (-0.7 + amount * 1.9) * (arm.root.userData.mirror as number);
}

function placeArm(arm: Arm, k: number): void {
  arm.root.position.copy(arm.pos.lerp(_target, k));
  _cq.setFromEuler(arm.rot);
  _tq.setFromEuler(_targetRot);
  _cq.slerp(_tq, k);
  arm.rot.setFromQuaternion(_cq);
  arm.root.rotation.copy(arm.rot);
}

/** Pose le corps, les mains, le jet et la flaque pour cette image. */
export function updateFirstPersonBody(fp: FirstPersonBody, f: BodyFrame): void {
  const k = 1 - Math.exp(-14 * f.dt);
  fp.fingerBlend += ((f.gesture === 'finger' ? 1 : 0) - fp.fingerBlend) * k;
  const finger = fp.fingerBlend;
  const peeing = f.onFoot && f.gesture === 'pee';

  fp.view.visible = (f.onFoot || f.cockpitCam) && finger > 0.02;
  fp.view.position.copy(f.camera.position);
  fp.view.quaternion.copy(f.camera.quaternion);

  // main droite du doigt d'honneur : monte du bas de l'écran jusque devant le visage
  _target.set(0.18 - finger * 0.05, -0.8 + finger * 0.72, -0.4);
  _targetRot.set(0.08, 0, 0.14);
  placeArm(fp.right, k);
  curl(fp.right, 1, true);

  // torse et jambes aux pieds du chauffeur, jambes qui balancent en marchant
  const ground = f.groundAt(f.z);
  fp.body.visible = f.onFoot;
  fp.body.position.set(f.x, ground, f.z);
  fp.body.rotation.y = f.yaw;
  const swing = f.moving ? Math.sin(f.bob * 0.5) * 0.45 : 0;
  fp.legs[0].rotation.x = swing;
  fp.legs[1].rotation.x = -swing;
  // bras opposés aux jambes ; au pipi, les mains rejoignent le bas-ventre
  const pee = peeing ? 1 : 0;
  fp.arms.forEach((a, i) => {
    const side = i === 0 ? -1 : 1;
    a.rotation.x += ((pee ? -0.62 : side * swing * 0.8) - a.rotation.x) * k;
    a.rotation.z += ((pee ? -side * 0.42 : side * 0.08) - a.rotation.z) * k;
  });
  fp.arms[1].visible = finger < 0.3;

  // jet : gouttes sur une parabole qui part du bas-ventre
  const fx = Math.sin(f.yaw);
  const fz = Math.cos(f.yaw);
  fp.stream.visible = peeing;
  if (peeing) {
    const wob = Math.sin(f.time * 7) * 0.12;
    const ox = f.x + fx * 0.17;
    const oz = f.z + fz * 0.17;
    const oy = ground + 0.86;
    const vf = 1.45;
    const vu = 0.85;
    const vx = fx * vf - fz * wob;
    const vz = fz * vf + fx * wob;
    // temps de chute jusqu'au sol (y = ground)
    const T = (vu + Math.sqrt(vu * vu + 2 * 9.81 * 0.86)) / 9.81;
    for (let i = 0; i < DROPS; i++) {
      const t = (((i / DROPS + f.time * 1.9) % 1) + 1) % 1 * T;
      _p.set(ox + vx * t, oy + vu * t - 4.905 * t * t, oz + vz * t);
      _v.set(vx, vu - 9.81 * t, vz).normalize();
      _q.setFromUnitVectors(_up, _v);
      _s.setScalar(0.85 + 0.3 * ((i * 7) % 5) / 5);
      fp.stream.setMatrixAt(i, _m.compose(_p, _q, _s));
    }
    fp.stream.instanceMatrix.needsUpdate = true;
    // la flaque naît sous le point de chute et s'étale
    if (!fp.puddle.visible || fp.puddleAge > 0) {
      const lz = oz + vz * T;
      fp.puddle.position.set(ox + vx * T, f.groundAt(lz) + 0.04, lz);
      fp.puddle.scale.setScalar(0.05);
      fp.puddle.visible = true;
    }
    fp.puddleAge = 0;
    fp.puddle.scale.setScalar(Math.min(0.3, fp.puddle.scale.x + f.dt * 0.06));
    fp.puddleMat.opacity = 0.38;
  } else if (fp.puddle.visible) {
    // shortcut: une seule flaque à la fois, elle sèche en ~30 s ; un tableau de flaques si on en veut plusieurs
    fp.puddleAge += f.dt;
    fp.puddleMat.opacity = Math.max(0, 0.38 * (1 - fp.puddleAge / 30));
    if (fp.puddleMat.opacity === 0) fp.puddle.visible = false;
  }
}
