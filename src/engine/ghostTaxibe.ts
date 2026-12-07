import * as THREE from 'three';
import { TAXIBE_VEHICLES, type TaxibeLine } from '../data/madagascarData';
import type { PlayerSnapshot } from '../net/protocol';
import type { Exchange } from './boarding';
import { buildMalagasyTaxibe, type TaxibeModelRig } from './malagasyBusModels';
import { mergeRigid } from './mergeRigid';
import { follow } from './roadEvents';
import { LANE_LIMIT, terminusZoneAt, type Terminus } from './terminus';
import type { Bus } from './traffic';
import type { RoadQuery } from './vehiclePhysics';

/** Taxibe d'un autre joueur : le modèle et la peinture de son garage, avec son nom au-dessus. Sa position est celle qu'on affiche. */
export interface GhostTaxibe extends Bus {
  bus: TaxibeModelRig;
  nameSprite: THREE.Sprite;
  /** Dernier état reçu, et son heure d'arrivée (horloge de la page) */
  snap: PlayerSnapshot;
  at: number;
  hornAt: number;
  /** Dernier renversement déjà montré */
  lastHit: number;
  /** Dernier choc avec notre taxibe */
  lastHitTime: number;
  exchange: Exchange | null;
  dispose(): void;
}

function createNameSprite(name: string, color: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Pill background
  const radius = 32;
  ctx.fillStyle = 'rgba(28, 22, 19, 0.85)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(radius, 10);
  ctx.lineTo(canvas.width - radius, 10);
  ctx.quadraticCurveTo(canvas.width - 10, 10, canvas.width - 10, radius + 10);
  ctx.lineTo(canvas.width - 10, canvas.height - radius - 10);
  ctx.quadraticCurveTo(canvas.width - 10, canvas.height - 10, canvas.width - radius, canvas.height - 10);
  ctx.lineTo(radius, canvas.height - 10);
  ctx.quadraticCurveTo(10, canvas.height - 10, 10, canvas.height - radius - 10);
  ctx.lineTo(10, radius + 10);
  ctx.quadraticCurveTo(10, 10, radius, 10);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#FAF6F0';
  ctx.font = 'bold 44px "Inter", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 16), canvas.width / 2, canvas.height / 2 + 4);

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(5.0, 1.25, 1);
  sprite.renderOrder = 999;
  return sprite;
}

export function buildGhostTaxibe(name: string, colorHex: string, snap: PlayerSnapshot, line: TaxibeLine): GhostTaxibe {
  const vehicle = TAXIBE_VEHICLES.find((v) => v.id === snap.vehicle) ?? TAXIBE_VEHICLES[0];
  const bus = buildMalagasyTaxibe({ ...vehicle, stripeHex: snap.paint }, line);
  // Chauffeur, receveur et tableau de bord ne bougent pas chez les autres : fondus dans la caisse, bien moins d'objets à dessiner
  for (const o of [bus.heldBeer, bus.heldToka, bus.heldCigarette, ...bus.smokePuffs]) o.removeFromParent();
  mergeRigid(bus.chassis, [bus.slidingDoor, ...bus.seatedPassengers]);
  bus.root.rotation.order = 'YXZ';

  const nameSprite = createNameSprite(name, colorHex);
  nameSprite.position.y = 4;
  bus.root.add(nameSprite);

  return {
    id: snap.id,
    bus,
    nameSprite,
    snap,
    at: performance.now(),
    z: snap.z,
    lane: snap.laneOffset,
    x: 0,
    yaw: snap.yaw,
    v: 0,
    dir: snap.routeDir,
    hornAt: -Infinity,
    lastHit: snap.hits.at(-1)?.[0] ?? 0,
    lastHitTime: 0,
    exchange: null,
    dispose() {
      bus.root.removeFromParent();
      bus.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      nameSprite.material.map?.dispose();
      nameSprite.material.dispose();
    }
  };
}

/** Fait avancer le taxibe d'un autre joueur entre deux messages, et montre ce qu'il fait. `eye` : position de la caméra. */
export function moveGhost(g: GhostTaxibe, road: RoadQuery, termini: Terminus[], now: number, dt: number, eye: THREE.Vector3): void {
  const { snap, bus } = g;
  const age = (now - g.at) / 1000;
  const vz = snap.vForward * Math.cos(snap.yaw);
  g.z = follow(g.z, snap.z, vz, age, dt);
  g.lane = follow(g.lane, snap.laneOffset, snap.vForward * Math.sin(snap.yaw) - road.getRoadSlopeX(snap.z) * vz, age, dt);
  g.yaw += shortestAngle(g.yaw, snap.yaw) * (1 - Math.exp(-11 * dt));
  g.x = road.getRoadX(g.z) + g.lane;
  g.v = age < 1 ? snap.vForward : 0;
  g.dir = snap.routeDir;

  const kerb = terminusZoneAt(termini, g.z) ? 0 : 0.12 * THREE.MathUtils.smoothstep(Math.abs(g.lane), LANE_LIMIT - 0.6, LANE_LIMIT + 0.4);
  const slope = (road.getRoadY(g.z + 1.5) - road.getRoadY(g.z - 1.5)) / 3;
  bus.root.position.set(g.x, road.getRoadY(g.z) + 0.04 + kerb, g.z);
  bus.root.rotation.set(-Math.atan(slope * Math.cos(g.yaw)), g.yaw, 0);
  for (const w of bus.wheelMeshes) w.rotation.x += (g.v / bus.wheelRadius) * dt;
  for (const p of bus.frontSteerPivots) p.rotation.y = snap.steerAngle;
  bus.brakeLightMat.emissive.setHex(snap.braking ? 0xff1e1e : 0x450a0a);
  bus.brakeLightMat.emissiveIntensity = snap.braking ? 1.8 : 0.35;
  bus.seatedPassengers.forEach((p, i) => (p.visible = i < snap.passengers));
  bus.slidingDoor.position.z = THREE.MathUtils.lerp(bus.slidingDoor.position.z, g.exchange ? -0.6 : 0.45, dt * 6);
  // Son nom grossit quand il klaxonne ; tout près, il garde sa taille à l'écran au lieu de le remplir
  const horn = Math.min(1, (now - g.hornAt) / 500);
  const far = eye.distanceTo(bus.root.position);
  g.nameSprite.visible = far > 6;
  g.nameSprite.scale.set(5, 1.25, 1).multiplyScalar((1 + Math.sin(horn * Math.PI) * 0.3) * Math.min(1, far / 14));
}

/**
 * Shortest angular difference between a and b, in (-PI, PI].
 */
export function shortestAngle(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
