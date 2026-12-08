/**
 * tools/ragdollCheck.ts — Banc d'essai du ragdoll piéton (src/engine/pedestrianRagdoll.ts).
 *
 * Lance un piéton (squelette factice, sans maillage) devant un taxibe à 12, 36 et 70 km/h,
 * au centre puis sur le coin du pare-chocs, et vérifie : distance de projection croissante,
 * 0 à 2 rebonds, immobilisation couchée à plat, jamais caché, accessoire détaché puis rattaché.
 *
 *   npx esbuild tools/ragdollCheck.ts --bundle --format=esm --platform=node \
 *     --outfile=ragdollCheck.mjs && node ragdollCheck.mjs
 */
import * as THREE from 'three';
import { PedestrianRagdoll } from '../src/engine/pedestrianRagdoll';
import type { ArticulatedPersonRig } from '../src/engine/malagasyCharacters';

const DT = 1 / 60;

function fakeRig() {
  const g = () => new THREE.Group();
  const rig: ArticulatedPersonRig = {
    group: g(), body: g(), torso: g(), head: g(),
    leftArm: g(), rightArm: g(), leftElbow: g(), rightElbow: g(),
    leftLeg: g(), rightLeg: g(), leftKnee: g(), rightKnee: g(),
    seated: false, accessories: []
  };
  const hat = new THREE.Object3D();
  rig.head.add(hat);
  rig.accessories.push(hat);
  return { rig, hat };
}

const world = { groundY: () => 0, roadX: () => 0 };

function run(kmh: number, offset: number) {
  const scene = new THREE.Scene();
  const { rig, hat } = fakeRig();
  scene.add(rig.group);
  rig.group.position.set(0, 0, 0);
  rig.group.rotation.y = Math.PI / 2; // traverse la chaussée
  const rd = new PedestrianRagdoll(rig);
  const v = kmh / 3.6;
  rd.launch({ busVx: 0, busVz: v, rightX: 1, rightZ: 0, offset });
  const hatDetached = hat.parent === scene;
  const vel = rd['vel'] as THREE.Vector3;
  let bounces = 0;
  let maxH = 0;
  let maxYawRate = 0;
  let restAt = -1;
  let prevVy = vel.y;
  let prevYaw = rig.group.rotation.y;
  for (let i = 0; i < 60 * 12; i++) {
    rd.step(DT, world);
    if (prevVy < -0.75 && vel.y > 0) bounces++;
    prevVy = vel.y;
    maxH = Math.max(maxH, rd.com.y);
    const dYaw = Math.abs(Math.atan2(Math.sin(rig.group.rotation.y - prevYaw), Math.cos(rig.group.rotation.y - prevYaw))) / DT;
    if (i > 0) maxYawRate = Math.max(maxYawRate, dYaw);
    prevYaw = rig.group.rotation.y;
    if (restAt < 0 && rd['atRest']) restAt = i * DT;
  }
  const dist = Math.hypot(rd.com.x, rd.com.z);
  const flat = Math.abs(Math.abs(rd['pitch'] as number) - Math.PI / 2) < 0.03 && Math.abs(rd.com.y - 0.12) < 0.02;
  const hatOnGround = hat.parent === scene && hat.position.y < 0.2;
  rd.release();
  return { kmh, offset, dist, bounces, maxH, maxYawRate, restAt, flat, hatDetached, hatOnGround, hatBack: hat.parent === rig.head, visible: rig.group.visible };
}

const results = [run(12, 0), run(36, 0), run(70, 0), run(36, 0.8)];
console.table(results.map((r) => ({ ...r, dist: r.dist.toFixed(1), maxH: r.maxH.toFixed(2), maxYawRate: r.maxYawRate.toFixed(1) })));

const [low, mid, high, corner] = results;
const checks: [string, boolean][] = [
  ['bousculade < 20 km/h : 1–2,5 m', low.dist >= 1 && low.dist <= 2.5],
  ['36 km/h : projection de plusieurs mètres', mid.dist > 4],
  ['70 km/h : plus loin qu’à 36 km/h', high.dist > mid.dist],
  ['0 à 2 rebonds à chaque vitesse', results.every((r) => r.bounces <= 2)],
  ['au moins un rebond au-delà de 20 km/h', mid.bounces >= 1 && high.bounces >= 1],
  ['immobile en moins de 8 s', results.every((r) => r.restAt > 0 && r.restAt < 8)],
  ['couché à plat au sol', results.every((r) => r.flat)],
  ['jamais caché', results.every((r) => r.visible)],
  ['coin du pare-chocs : vrille en lacet plus forte qu’au centre', corner.maxYawRate > mid.maxYawRate * 2],
  ['accessoire détaché, retombé au sol, puis rattaché', results.every((r) => r.hatDetached && r.hatOnGround && r.hatBack)]
];
let ok = 0;
for (const [name, pass] of checks) {
  console.log(`${pass ? 'OK  ' : 'ÉCHEC'} ${name}`);
  if (pass) ok++;
}
console.log(`\n${ok}/${checks.length}`);
process.exit(ok === checks.length ? 0 : 1);
