import * as THREE from 'three';
import { pointHitsObb2D, type Obb2D } from './collision2d';
import type { ArticulatedPersonRig } from './malagasyCharacters';

export interface RagdollWorldSampler {
  /** Hauteur du sol (chaussée, bordure ou trottoir) au point x, z */
  groundY: (x: number, z: number) => number;
  roadX: (z: number) => number;
}

export interface RagdollImpact {
  /** Vitesse monde du taxibe au moment du choc (m/s) */
  busVx: number;
  busVz: number;
  /** Vecteur latéral unitaire du taxibe (vers sa droite) */
  rightX: number;
  rightZ: number;
  /** Décalage latéral du point d'impact sur le pare-chocs ∈ [-1, 1] (0 = centre) */
  offset: number;
}

const G = -9.81;
/** Centre de masse (bassin) au-dessus des pieds : pivot de toutes les rotations */
const COM_H = 0.92;
/** Demi-épaisseur du corps couché */
const FLAT_H = 0.12;
const RESTITUTION = 0.25;
const BOUNCE_MIN = 0.75;
const MU = 0.78;
/** Façades à 12,6 m de l'axe : le corps s'arrête contre le mur */
const MAX_LATERAL = 11.5;
const SUBSTEP = 1 / 120;
const HALF_PI = Math.PI / 2;

const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

/** Rapproche une rotation de sa cible : le retard donne l'inertie des membres. */
const ease = (e: THREE.Euler, x: number, y: number, z: number, k: number) =>
  e.set(e.x + (x - e.x) * k, e.y + (y - e.y) * k, e.z + (z - e.z) * k);

interface LooseProp {
  obj: THREE.Object3D;
  parent: THREE.Object3D;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  still: boolean;
}

/**
 * Ragdoll biomécanique d'un piéton percuté, piloté sur son squelette articulé existant.
 * Le corps est un solide (centre de masse + tangage / roulis / lacet) ; les membres suivent
 * trois phases : vol (coup du lapin, bras écartés), rebonds et glissade, posture finale au sol.
 * Créé une fois par piéton : `launch` au choc, `release` au recyclage (aucune allocation en jeu).
 */
export class PedestrianRagdoll {
  active = false;
  /** Centre de masse monde */
  readonly com = new THREE.Vector3();
  private readonly vel = new THREE.Vector3();
  private readonly rig: ArticulatedPersonRig;
  private readonly loose: LooseProp[];
  private pitch = 0;
  private yaw = 0;
  private roll = 0;
  private wPitch = 0;
  private wYaw = 0;
  private wRoll = 0;
  private t = 0;
  private ground = 0;
  private grounded = false;
  private atRest = false;
  private bounces = 0;

  constructor(rig: ArticulatedPersonRig) {
    this.rig = rig;
    this.loose = rig.accessories.map((obj) => ({
      obj,
      parent: obj.parent!,
      pos: obj.position.clone(),
      quat: obj.quaternion.clone(),
      vel: new THREE.Vector3(),
      spin: new THREE.Vector3(),
      still: false
    }));
  }

  /** Transfert d'inertie au moment exact du choc. */
  launch(p: RagdollImpact) {
    const g = this.rig.group;
    const v = Math.hypot(p.busVx, p.busVz);
    const kmh = v * 3.6;
    // bousculade < 20 km/h, choc franc sur la face avant haute, catapultage > 50 km/h
    const vy = kmh < 20 ? 1.2 : kmh < 50 ? 3.4 + (1.6 * (kmh - 20)) / 30 : 5.5 + 2.7 * Math.min(1, (kmh - 50) / 40);
    const side = Math.abs(p.offset) > 0.05 ? Math.sign(p.offset) : Math.random() < 0.5 ? -1 : 1;
    const fwdK = 1.05 + 0.25 * Math.min(v / 20, 1);
    const latK = side * (1.6 + 0.24 * v);
    this.vel.set(p.busVx * fwdK + p.rightX * latK, vy, p.busVz * fwdK + p.rightZ * latK);

    g.rotation.order = 'YXZ';
    this.yaw = g.rotation.y;
    this.pitch = 0;
    this.roll = 0;
    this.com.set(g.position.x, g.position.y + COM_H, g.position.z);
    this.ground = g.position.y;

    // Bascule vers la direction de projection d (axe up × d), exprimée dans le repère du piéton.
    const h = Math.hypot(this.vel.x, this.vel.z) || 1;
    const dx = this.vel.x / h;
    const dz = this.vel.z / h;
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const tip = Math.min(13, 2.5 + 0.55 * v);
    this.wPitch = tip * (dz * cy + dx * sy);
    this.wRoll = tip * (dz * sy - dx * cy);
    // Coin du pare-chocs : vrille (lacet + roulis autour de d) proportionnelle à Δx·v
    const twist = p.offset * v * (Math.abs(p.offset) > 0.35 ? 1 : 0.3);
    this.wYaw = 0.9 * twist;
    this.wPitch += 0.6 * twist * (dx * cy - dz * sy);
    this.wRoll += 0.6 * twist * (dx * sy + dz * cy);

    this.t = 0;
    this.grounded = false;
    this.atRest = false;
    this.bounces = 0;
    this.active = true;
    this.rig.body.position.set(0, 0, 0);
    this.rig.torso.rotation.set(0, 0, 0);

    // Sac, sobika, chapeau : trajectoire balistique légère et indépendante
    const world = g.parent;
    if (!world) return;
    for (const lp of this.loose) {
      world.attach(lp.obj);
      const r = 0.6 + Math.random() * 0.5;
      lp.vel.set(this.vel.x * r + (Math.random() - 0.5) * 2, vy * 0.8 + 1 + Math.random() * 1.5, this.vel.z * r + (Math.random() - 0.5) * 2);
      lp.spin.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 14);
      lp.still = false;
    }
  }

  /** Le taxibe qui continue sur le corps le pousse devant lui. Renvoie true au contact. */
  push(obb: Obb2D, busVx: number, busVz: number): boolean {
    if (!this.active) return false;
    const v = Math.hypot(busVx, busVz);
    if (v < 0.35 || this.com.y - this.ground > 2.4 || !pointHitsObb2D(this.com.x, this.com.z, obb, 0.3)) return false;
    if ((this.vel.x * busVx + this.vel.z * busVz) / v >= v) return false; // déjà plus rapide que le pare-chocs
    const side = (this.com.x - obb.cx) * obb.rightX + (this.com.z - obb.cz) * obb.rightZ >= 0 ? 1 : -1;
    this.vel.set(busVx * 1.05 + obb.rightX * side * 1.2, Math.max(this.vel.y, 0.9), busVz * 1.05 + obb.rightZ * side * 1.2);
    this.wYaw += side * 2;
    this.atRest = false;
    this.bounces = 0;
    return true;
  }

  step(dt: number, world: RagdollWorldSampler) {
    if (!this.active) return;
    this.t += dt;
    if (!this.atRest) {
      const n = Math.ceil(dt / SUBSTEP);
      for (let i = 0; i < n; i++) this.integrate(dt / n, world);
    }
    this.stepProps(dt, world);
    this.pose(dt);
  }

  /** Remet le piéton dans le pool : accessoires rattachés, simulation arrêtée. */
  release() {
    this.active = false;
    for (const lp of this.loose) {
      lp.parent.add(lp.obj);
      lp.obj.position.copy(lp.pos);
      lp.obj.quaternion.copy(lp.quat);
    }
  }

  private integrate(h: number, world: RagdollWorldSampler) {
    const vel = this.vel;
    const com = this.com;
    vel.y += G * h;
    com.addScaledVector(vel, h);
    this.pitch = wrap(this.pitch + this.wPitch * h);
    this.yaw = wrap(this.yaw + this.wYaw * h);
    this.roll = wrap(this.roll + this.wRoll * h);

    // Appui au sol : debout ≈ COM_H, couché ≈ FLAT_H (corps vu comme une capsule)
    const upY = Math.cos(this.pitch) * Math.cos(this.roll);
    this.ground = world.groundY(com.x, com.z);
    const pen = this.ground + FLAT_H + (COM_H - FLAT_H) * Math.abs(upY) - com.y;
    this.grounded = pen > 0;
    if (this.grounded) {
      com.y += pen;
      if (vel.y < 0) {
        const vin = -vel.y;
        // 1 à 2 rebonds secs ; ensuite contact amorti (la vrille relève parfois le corps en se couchant)
        const bounce = vin > BOUNCE_MIN && this.bounces < 2;
        if (bounce) this.bounces++;
        vel.y = bounce ? vin * RESTITUTION : 0;
        // Coulomb : la perte horizontale suit l'impulsion normale (choc puis glissade, μ = 0.78)
        this.friction(MU * (vin + vel.y));
        if (bounce) {
          this.wPitch *= 0.55;
          this.wRoll *= 0.55;
          this.wYaw *= 0.55;
        }
      }
      // Le buste se couche à plat (tangage → ±π/2 : sur le ventre ou sur le dos)
      const damp = Math.exp(-6 * h);
      this.wPitch *= damp;
      this.wRoll *= damp;
      this.wYaw *= damp;
      const target = this.pitch >= 0 ? HALF_PI : -HALF_PI;
      this.pitch += (target - this.pitch) * (1 - Math.exp(-5 * h));
      if (vel.lengthSq() < 0.0025 && Math.abs(target - this.pitch) < 0.02) {
        this.atRest = true;
        this.wPitch = this.wRoll = this.wYaw = 0;
      }
    }
    const rx = world.roadX(com.z);
    if (Math.abs(com.x - rx) > MAX_LATERAL) {
      com.x = rx + Math.sign(com.x - rx) * MAX_LATERAL;
      vel.x *= -0.2;
    }
  }

  private friction(dv: number) {
    const sp = Math.hypot(this.vel.x, this.vel.z);
    const k = sp > dv ? (sp - dv) / sp : 0;
    this.vel.x *= k;
    this.vel.z *= k;
  }

  private stepProps(dt: number, world: RagdollWorldSampler) {
    for (const lp of this.loose) {
      if (lp.still || lp.obj.parent === lp.parent) continue;
      const o = lp.obj;
      lp.vel.y += G * dt;
      o.position.addScaledVector(lp.vel, dt);
      o.rotation.set(o.rotation.x + lp.spin.x * dt, o.rotation.y + lp.spin.y * dt, o.rotation.z + lp.spin.z * dt);
      const gy = world.groundY(o.position.x, o.position.z) + 0.06;
      if (o.position.y < gy) {
        o.position.y = gy;
        if (lp.vel.y < -1.2) {
          lp.vel.set(lp.vel.x * 0.6, -lp.vel.y * 0.3, lp.vel.z * 0.6);
          lp.spin.multiplyScalar(0.5);
        } else lp.still = true;
      }
    }
  }

  /** Place le groupe (pivot au centre de masse) et anime les membres selon la phase. */
  private pose(dt: number) {
    const r = this.rig;
    const g = r.group;
    g.rotation.set(this.pitch, this.yaw, this.roll);
    // axe « haut » du corps en monde (Euler YXZ), sans allocation
    const cr = Math.cos(this.roll);
    const ux = -Math.sin(this.roll);
    const uy = cr * Math.cos(this.pitch);
    const uz = cr * Math.sin(this.pitch);
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    g.position.set(
      this.com.x - COM_H * (ux * cy + uz * sy),
      this.com.y - COM_H * uy,
      this.com.z - COM_H * (uz * cy - ux * sy)
    );

    const t = this.t;
    if (this.atRest) {
      // Posture finale asymétrique : bras replié / bras étendu, une jambe fléchie, tête de côté, respiration
      const k = 1 - Math.exp(-2.5 * dt);
      const faceUp = this.pitch < 0;
      ease(r.head.rotation, 0, faceUp ? 0.7 : 1.15, 0, k);
      ease(r.leftArm.rotation, 0, 0, 0.6, k);
      ease(r.leftElbow.rotation, 0, 0, 1.9, k);
      ease(r.rightArm.rotation, 0, 0, -2.5, k);
      ease(r.rightElbow.rotation, -0.15, 0, 0, k);
      ease(r.leftLeg.rotation, faceUp ? -0.75 : 0, 0, 0.3, k);
      ease(r.leftKnee.rotation, faceUp ? 1.35 : 1.0, 0, 0, k);
      ease(r.rightLeg.rotation, 0.05, 0, -0.08, k);
      ease(r.rightKnee.rotation, 0.08, 0, 0, k);
      r.torso.rotation.x = Math.sin(t * 1.7) * 0.012;
    } else if (!this.grounded) {
      // Vol : coup du lapin (120 ms), bras écartés par la force centrifuge, jambes asymétriques (15°–45°)
      const k = 1 - Math.exp(-14 * dt);
      const f = Math.sin(t * 9);
      if (t < 0.12) ease(r.head.rotation, -0.85, 0, 0, 0.6);
      else ease(r.head.rotation, -0.25 + f * 0.15, f * 0.3, 0, k);
      ease(r.leftArm.rotation, -0.4 + f * 0.35, 0, 1.35, k);
      ease(r.rightArm.rotation, -0.2 - f * 0.35, 0, -1.5, k);
      ease(r.leftElbow.rotation, -0.6, 0, 0, k);
      ease(r.rightElbow.rotation, -0.5, 0, 0, k);
      ease(r.leftLeg.rotation, -0.5 + f * 0.2, 0, 0.15, k);
      ease(r.rightLeg.rotation, 0.35 - f * 0.2, 0, -0.1, k);
      ease(r.leftKnee.rotation, 0.3, 0, 0, k);
      ease(r.rightKnee.rotation, 0.75, 0, 0, k);
    } else {
      // Glissade : les membres traînent avec retard (suivi lent)
      const k = 1 - Math.exp(-4 * dt);
      ease(r.head.rotation, -0.2, 0, 0, k);
      ease(r.leftArm.rotation, 0, 0, 2.4, k);
      ease(r.rightArm.rotation, 0, 0, -2.2, k);
      ease(r.leftElbow.rotation, -0.3, 0, 0, k);
      ease(r.rightElbow.rotation, -0.3, 0, 0, k);
      ease(r.leftLeg.rotation, 0, 0, 0.12, k);
      ease(r.rightLeg.rotation, 0, 0, -0.12, k);
      ease(r.leftKnee.rotation, 0.2, 0, 0, k);
      ease(r.rightKnee.rotation, 0.35, 0, 0, k);
    }
  }
}
