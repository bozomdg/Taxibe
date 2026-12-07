import * as THREE from 'three';
import { shortestAngle } from './ghostTaxibe';
import { follow, pursue, stepCrash, type Crash } from './roadEvents';
import { toLocal, type RingPath, type Terminus } from './terminus';
import type { RoadQuery } from './vehiclePhysics';

/** Taxibe en course : le nôtre ou celui d'un autre joueur */
export interface Bus {
  id: string;
  z: number;
  /** Écart avec l'axe de la route ; x et yaw sont dans le monde */
  lane: number;
  x: number;
  yaw: number;
  v: number;
  dir: 1 | -1;
}

export interface TrafficCar {
  zPos: number;
  dir: 1 | -1;
  laneX: number;
  baseLaneX: number;
  baseSpeed: number;
  currentSpeed: number;
  mass: number;
  mesh: THREE.Group;
  type: '2cv' | '4l' | 'brousse';
  length: number;
  lastHitTime: number;
  /** Tour du rond-point d'une gare routière en cours (abscisse s sur le trajet) */
  ring: { t: Terminus; path: RingPath; s: number } | null;
  crash: Crash | null;
  /** À plusieurs : le joueur qui conduit cette voiture et ce qu'il en a dit ; null : c'est nous */
  net: { by: string; at: number; z: number; lane: number; v: number; yaw: number; s: number } | null;
}

export interface Street {
  road: RoadQuery;
  /** [départ, arrivée], avec le trajet des voitures autour de chaque rond-point */
  termini: Terminus[];
  ringPaths: RingPath[];
  cars: TrafficCar[];
  buses: Bus[];
  /** Personnes sur la chaussée : on s'arrête si elles sont à moins de `wide` de notre voie */
  people: { z: number; lane: number; wide: number }[];
}

/** Distance laissée derrière un taxibe : une voiture plus proche boucherait sa caméra de poursuite */
const CAMERA_ROOM = 8;
/** On roule à droite : −3,05 m à l'aller, +3,05 m au retour */
const laneOf = (dir: 1 | -1) => (dir === 1 ? -3.05 : 3.05);

export function newCar(mesh: THREE.Group, type: TrafficCar['type'], zPos: number, dir: 1 | -1, baseSpeed: number): TrafficCar {
  mesh.rotation.order = 'YXZ';
  return {
    zPos,
    dir,
    laneX: laneOf(dir),
    baseLaneX: laneOf(dir),
    baseSpeed,
    currentSpeed: baseSpeed,
    mass: type === 'brousse' ? 2100 : 780,
    mesh,
    type,
    length: type === 'brousse' ? 6.2 : 4.4,
    lastHitTime: 0,
    ring: null,
    crash: null,
    net: null
  };
}

/**
 * Une voiture suit sa file, s'arrête devant les gens, double un taxibe arrêté et, au bout de la ligne, fait le tour
 * du rond-point pour repartir dans l'autre sens. honker : taxibe qui vient de klaxonner ; prey : celui que cette voiture poursuit.
 */
export function driveCar(car: TrafficCar, street: Street, dt: number, honker: Bus | null, prey: Bus | null): void {
  const { termini, ringPaths, cars, buses, people } = street;
  let minAheadGap = Infinity;
  let aheadSpeed = car.baseSpeed;
  let targetSpeed = car.baseSpeed;
  const ahead = (gap: number, speed: number) => {
    if (gap >= minAheadGap) return false;
    minAheadGap = gap;
    aheadSpeed = speed;
    return true;
  };
  const ti = car.dir === 1 ? 1 : 0;

  if (car.ring) {
    // --- Tour du rond-point : on suit la voiture de devant, on cède au taxibe ---
    const ring = car.ring;
    for (const other of cars) {
      if (other === car) continue;
      const bumpers = (car.length + other.length) * 0.5;
      if (other.ring) {
        if (other.ring.t === ring.t && other.ring.s > ring.s) ahead(other.ring.s - ring.s - bumpers, other.currentSpeed);
      } else if (other.dir === -ring.t.arriveDir) {
        // Voiture qui vient de ressortir sur la voie de retour
        const away = ring.path.qJoin - toLocal(ring.t, 0, other.zPos).q;
        if (away > -2 && away < 30 && Math.abs(other.laneX - other.baseLaneX) < 1.5) {
          ahead(ring.path.length - ring.s + away - bumpers, other.currentSpeed);
        }
      }
    }
    for (const ds of [2.5, 5.5, 8.5, 11.5, 14.5]) {
      const p = ring.path.at(ring.s + ds);
      if (buses.some((b) => Math.hypot(p.x - b.x, p.z - b.z) < 3.6)) {
        ahead(ds - car.length * 0.5 - 1.2, 0);
        break;
      }
    }
    targetSpeed = Math.min(car.baseSpeed, 6.2);
  } else {
    const towards = termini[ti];
    const toJoin = ringPaths[ti].qJoin - toLocal(towards, 0, car.zPos).q;
    const nearStation = toJoin < 75;

    // 1. Voitures devant dans le même sens (et celles déjà engagées au rond-point)
    for (const other of cars) {
      if (other === car) continue;
      const bumpers = (car.length + other.length) * 0.5;
      if (other.ring) {
        if (other.ring.t === towards && toJoin < 45) ahead(toJoin + other.ring.s - bumpers, other.currentSpeed);
        continue;
      }
      if (other.dir !== car.dir && !other.crash) continue;
      if (Math.abs(other.laneX - car.laneX) > 1.85) continue;
      const dz = (other.zPos - car.zPos) * car.dir;
      if (dz > 0) ahead(dz - bumpers, other.crash ? 0 : other.currentSpeed);
    }
    const trafficGap = minAheadGap;
    const chasing = prey?.dir === car.dir ? prey : null;

    // 2. Taxibe devant dans la même voie, ou qui arrive en face à contresens : on freine plus tôt
    let blockedByStoppedBus = false;
    for (const b of buses) {
      const dz = (b.z - car.zPos) * car.dir;
      if (b === chasing || dz <= 0 || Math.abs(b.lane - car.laneX) >= 2.15) continue;
      const speed = b.dir === car.dir ? Math.max(0, b.v) : 0;
      const room = b.dir === car.dir ? CAMERA_ROOM : Math.max(0, b.v) * 1.2;
      if (ahead(dz - (car.length * 0.5 + 3.4) - room, speed)) blockedByStoppedBus = speed < 1.5;
    }

    for (const p of people) {
      const gap = (p.z - car.zPos) * car.dir - car.length * 0.5;
      if (gap > 0 && Math.abs(p.lane - car.laneX) < p.wide) ahead(gap, 0);
    }

    // 3. Overtaking / squeezing past stopped bus if oncoming lane is clear, or yielding to honk
    //    (aux abords d'une gare, chacun reste dans sa voie)
    let desiredLane = car.baseLaneX;
    if (chasing) {
      const plan = pursue((car.zPos - chasing.z) * car.dir, chasing.v, chasing.lane);
      targetSpeed = plan.speed;
      // Voiture devant : la police passe au milieu de la route
      desiredLane = trafficGap < 30 ? 0 : plan.lane;
    } else if (honker && !nearStation && Math.abs(car.zPos - honker.z) < 28 && car.dir === honker.dir) {
      // Pull slightly closer to curb when player honks
      desiredLane = car.baseLaneX - car.dir * 0.65;
    } else if (blockedByStoppedBus && !nearStation && minAheadGap < 18 && minAheadGap > 2) {
      const oncoming = (z: number) => (z - car.zPos) * car.dir > -10 && (z - car.zPos) * car.dir < 58;
      const clear =
        !cars.some((o) => !o.ring && o.dir !== car.dir && oncoming(o.zPos)) &&
        !buses.some((b) => b.dir !== car.dir && b.v > 1.5 && oncoming(b.z));
      // Squeeze near center line
      if (clear) desiredLane = -car.dir * 0.45;
    }
    if (!car.crash) car.laneX = THREE.MathUtils.lerp(car.laneX, desiredLane, dt * 2.6);
    // On ralentit en arrivant au rond-point
    if (toJoin < 45) targetSpeed = Math.min(targetSpeed, 5.2 + Math.max(0, toJoin) * 0.1);
  }

  // 4. Longitudinal speed controller (IDM-style safe braking to zero in traffic jams)
  const safeStopGap = 4.2;
  const cautionDist = 17.5;
  if (minAheadGap <= safeStopGap) targetSpeed = 0;
  else if (minAheadGap < cautionDist) {
    const ratio = (minAheadGap - safeStopGap) / (cautionDist - safeStopGap);
    targetSpeed = Math.min(targetSpeed, aheadSpeed * 0.9 + car.baseSpeed * ratio * 0.55);
  }
  const accelRate = targetSpeed < car.currentSpeed ? 6.5 : 2.4;
  car.currentSpeed = THREE.MathUtils.lerp(car.currentSpeed, targetSpeed, dt * accelRate);
  if (car.currentSpeed < 0.08 && targetSpeed === 0) car.currentSpeed = 0;

  // 5. Avance : sur la ligne, puis autour du rond-point, puis retour dans l'autre sens
  if (car.ring) {
    const ring = car.ring;
    ring.s += car.currentSpeed * dt;
    if (ring.s >= ring.path.length) {
      car.dir = car.dir === 1 ? -1 : 1;
      car.laneX = car.baseLaneX = laneOf(car.dir);
      car.zPos = ring.t.cz + ring.t.arriveDir * (ring.path.qJoin - (ring.s - ring.path.length));
      car.ring = null;
    }
  } else if (car.crash) {
    car.currentSpeed = Math.hypot(car.crash.vx, car.crash.vz);
    if (stepCrash(car, car.crash, dt)) car.crash = null;
  } else {
    car.zPos += car.dir * car.currentSpeed * dt;
    const q = toLocal(termini[ti], 0, car.zPos).q;
    if (q >= ringPaths[ti].qJoin) car.ring = { t: termini[ti], path: ringPaths[ti], s: q - ringPaths[ti].qJoin };
  }
}

/** Ce qu'on dit d'une voiture aux autres joueurs, et que lit hearCar */
export const carRow = (car: TrafficCar): number[] => [
  car.zPos,
  car.laneX,
  car.crash ? car.crash.vz * car.dir : car.currentSpeed,
  car.dir,
  car.crash?.yaw ?? 0,
  car.ring?.s ?? -1
];

/** Un autre joueur conduit cette voiture et vient d'en donner des nouvelles. */
export function hearCar(car: TrafficCar, by: string, at: number, [z, lane, v, dir, yaw, s]: number[]): void {
  car.net = { by, at, z, lane, v, yaw, s };
  car.dir = dir < 0 ? -1 : 1;
  car.baseLaneX = laneOf(car.dir);
}

/** Voiture conduite par un autre joueur : on la fait avancer entre deux nouvelles. */
export function followCar(car: TrafficCar, net: NonNullable<TrafficCar['net']>, street: Street, now: number, dt: number): void {
  const age = (now - net.at) / 1000;
  const k = 1 - Math.exp(-10 * dt);
  car.currentSpeed = Math.abs(net.v);
  if (net.s >= 0) {
    const ti = car.dir === 1 ? 1 : 0;
    const path = street.ringPaths[ti];
    const s = car.ring ? follow(car.ring.s, net.s, net.v, age, dt) : net.s;
    car.ring = { t: street.termini[ti], path, s: Math.min(s, path.length) };
    return;
  }
  car.ring = null;
  car.zPos = follow(car.zPos, net.z, car.dir * net.v, age, dt);
  car.laneX += (net.lane - car.laneX) * k;
  const yaw = car.crash?.yaw ?? 0;
  // t : passé le délai d'immobilité, la voiture se redressera d'elle-même si elle nous revient
  car.crash = net.yaw === 0 ? null : { vz: car.dir * net.v, vx: 0, yaw: yaw + shortestAngle(yaw, net.yaw) * k, spin: 0, t: 5 };
}

export function placeCar(car: TrafficCar, road: RoadQuery): void {
  const { position, rotation } = car.mesh;
  if (car.ring) {
    const p = car.ring.path.at(car.ring.s);
    car.zPos = p.z;
    car.laneX = p.x - road.getRoadX(p.z);
    position.set(p.x, car.ring.t.y + 0.05, p.z);
    rotation.set(0, p.yaw, 0);
    return;
  }
  const z = car.zPos;
  const yaw = Math.atan2(road.getRoadSlopeX(z), 1);
  const pitch = -Math.atan2((road.getRoadY(z + 1.5) - road.getRoadY(z - 1.5)) / 3, 1);
  position.set(road.getRoadX(z) + car.laneX, road.getRoadY(z) + 0.05, z);
  rotation.set(car.dir * pitch, (car.dir === 1 ? yaw : yaw + Math.PI) + (car.crash?.yaw ?? 0), 0);
}
