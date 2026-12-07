import * as THREE from 'three';
import { animatePersonWalk } from './malagasyCharacters';
import type { StopVisual } from './malagasyWorld';
import type { Person } from './people';
import type { RoadQuery } from './vehiclePhysics';

/** Descente puis montée à un arrêt, pour notre taxibe ou celui d'un autre joueur */
export interface Exchange {
  stop: StopVisual;
  dir: 1 | -1;
  t: number;
  alight: number;
  boarders: Person[];
}

export const STOP_SECONDS = 2.45;
export const ALIGHT_SECONDS = 1.15;

export function openExchange(stop: StopVisual, dir: 1 | -1, alight: number, boarders: Person[]): Exchange {
  for (const p of boarders) p.boarding = true;
  return { stop, dir, t: 0, alight, boarders };
}

const door = new THREE.Vector3();
const walk = (who: THREE.Group, a: THREE.Vector3, b: THREE.Vector3, p: number, y: number) => {
  who.position.lerpVectors(a, b, p).setY(y);
  who.rotation.set(0, Math.atan2(b.x - a.x, b.z - a.z), 0);
};

/**
 * Montre ceux qui descendent puis ceux qui montent, entre le trottoir et la porte du taxibe.
 * shortcut: deux taxibe au même arrêt se partagent les six mêmes personnes qui descendent, en créer par taxibe si ça se voit.
 */
export function showExchange(x: Exchange, bus: THREE.Object3D, road: RoadQuery): void {
  bus.localToWorld(door.set(-1.35, 0.12, 0.45));
  const { stop, dir } = x;
  const y = road.getRoadY(stop.zPos) + 0.14;
  const out = x.t / ALIGHT_SECONDS;
  stop.alightingRigs.forEach((rig, i) => {
    const p = (out - i * 0.1) / 0.65;
    rig.group.visible = i < x.alight && out < 1 && p > 0 && p < 0.98;
    if (!rig.group.visible) return;
    const kerb = new THREE.Vector3(road.getRoadX(stop.zPos) - dir * (6.6 + (i % 2) * 0.6), 0, stop.zPos - dir * (1.8 - i * 0.9));
    walk(rig.group, door, kerb, p, y);
    animatePersonWalk(rig, p * 14 + i);
  });
  const into = (x.t - ALIGHT_SECONDS) / (STOP_SECONDS - ALIGHT_SECONDS);
  x.boarders.forEach((p, i) => {
    const k = (into - i * 0.08) / 0.62;
    p.obj.visible = k < 0.95;
    if (k <= 0 || !p.obj.visible || !p.rig) return;
    walk(p.obj, p.home, door, k, y);
    animatePersonWalk(p.rig, k * 14 + i);
  });
}

export function closeExchange(x: Exchange, done: boolean): void {
  for (const rig of x.stop.alightingRigs) rig.group.visible = false;
  x.boarders.forEach((p, i) => {
    p.boarding = false;
    p.obj.visible = !done;
    if (done) p.away = 45 + ((i * 37) % 55);
    else {
      // Reparti sans eux : ils regagnent leur place
      p.body.x = p.obj.position.x;
      p.body.z = p.obj.position.z;
      p.body.state = 'back';
    }
  });
}
