import * as THREE from 'three';
import { animatePersonWalk, animateZebuWalk, resetPersonPose, type ArticulatedPersonRig, type ZebuRig } from './malagasyCharacters';
import { newBody, stepBody, type Body } from './roadEvents';
import type { RoadQuery } from './vehiclePhysics';

/** Quelqu'un au bord de la route, ou un zébu : un taxibe peut le renverser. */
export interface Person {
  obj: THREE.Group;
  rig?: ArticulatedPersonRig;
  zebu?: ZebuRig;
  body: Body;
  /** Sa place et son cap quand tout va bien (monde) */
  home: THREE.Vector3;
  yaw: number;
  /** En train de monter dans un taxibe : c'est l'arrêt qui l'anime */
  boarding: boolean;
  /** Parti en taxibe : secondes avant qu'un autre passager prenne sa place */
  away: number;
}

export function newPerson(who: ArticulatedPersonRig | ZebuRig, home = new THREE.Vector3(), yaw = 0): Person {
  who.group.rotation.order = 'YXZ';
  const kind = 'legs' in who ? { zebu: who, body: newBody(380) } : { rig: who, body: newBody(70) };
  return { ...kind, obj: who.group, home, yaw, boarding: false, away: 0 };
}

/** Debout à sa place, à terre après un choc, ou sur le chemin du retour. */
export function settle(p: Person, road: RoadQuery, now: number, dt: number): void {
  const { body: b, home, obj } = p;
  if (p.boarding) return;
  if (p.away > 0) {
    p.away -= dt;
    if (p.away > 0) return;
    // Le suivant arrive à pied, de derrière l'arrêt
    obj.visible = true;
    b.x = home.x + Math.sign(home.x - road.getRoadX(home.z)) * 4;
    b.z = home.z;
    b.state = 'back';
  }
  // La foule suit le bus : sa place peut repartir à l'autre bout de la rue pendant qu'on est à terre
  if (b.state !== 'up' && Math.hypot(home.x - b.x, home.z - b.z) > 80) b.state = 'up';
  const before = b.state;
  const kerb = Math.abs(b.x - road.getRoadX(b.z)) > 6.2 ? 0.16 : 0.04;
  stepBody(b, home.x, home.z, road.getRoadY(b.z) + kerb, dt);
  // Couché, le corps repose sur son flanc ou son dos, pas à moitié sous la route
  obj.position.set(b.x, b.y + Math.sin(b.tilt) * (p.zebu ? 0.3 : 0.16), b.z);
  const walking = b.state === 'back' && b.tilt === 0;
  obj.rotation.y = walking ? Math.atan2(home.x - b.x, home.z - b.z) : p.yaw;
  if (p.zebu) obj.rotation.z = b.tilt;
  else obj.rotation.x = -b.tilt;
  if (walking && p.zebu) animateZebuWalk(p.zebu, now * 0.006);
  else if (walking && p.rig) animatePersonWalk(p.rig, now * 0.006);
  else if (before === 'back' && b.state === 'up' && p.rig) resetPersonPose(p.rig);
}
