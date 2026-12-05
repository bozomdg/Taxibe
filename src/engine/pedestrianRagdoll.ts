import * as THREE from 'three';
import { ArticulatedPersonRig } from './malagasyCharacters';

interface RagdollParticle {
  pos: THREE.Vector3;
  prev: THREE.Vector3;
}

export interface RagdollWorldSampler {
  groundY: (z: number) => number;
  roadX: (z: number) => number;
}

/** Indices particules : 0 head, 1 chest, 2 pelvis, 3-4 L arm, 5-6 R arm, 7-8 L leg, 9-10 R leg */
const REST_LOCAL: THREE.Vector3[] = [
  new THREE.Vector3(0, 1.47, 0),
  new THREE.Vector3(0, 1.08, 0),
  new THREE.Vector3(0, 0.78, 0),
  new THREE.Vector3(0.22, 1.26, 0),
  new THREE.Vector3(0.22, 0.8, 0),
  new THREE.Vector3(-0.22, 1.26, 0),
  new THREE.Vector3(-0.22, 0.8, 0),
  new THREE.Vector3(0.085, 0.72, 0),
  new THREE.Vector3(0.085, 0.04, 0),
  new THREE.Vector3(-0.085, 0.72, 0),
  new THREE.Vector3(-0.085, 0.04, 0)
];

const BONES: [number, number][] = [
  [0, 1],
  [1, 2],
  [1, 3],
  [3, 4],
  [1, 5],
  [5, 6],
  [2, 7],
  [7, 8],
  [2, 9],
  [9, 10],
  [3, 7],
  [5, 9]
];

const GRAVITY = -22;
const AIR_DAMPING = 0.985;
const GROUND_FRICTION = 0.68;
const CONSTRAINT_ITERATIONS = 5;
const MAX_LATERAL_OFFSET = 13;

/**
 * Ragdoll verlet léger pilotant un ArticulatedPersonRig existant.
 * Corps visible après impact, ancré au sol, réagit au passage du véhicule.
 */
export class PedestrianRagdoll {
  readonly particles: RagdollParticle[];
  private readonly restLengths: number[];
  readonly hitAt: number;
  readonly impactSpeed: number;
  active = true;

  private readonly group: THREE.Group;
  private readonly rig: ArticulatedPersonRig;
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpLocal = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpFrom = new THREE.Vector3(0, -1, 0);

  constructor(
    rig: ArticulatedPersonRig,
    group: THREE.Group,
    impactDir: THREE.Vector3,
    impactSpeed: number,
    nowMs: number
  ) {
    this.rig = rig;
    this.group = group;
    this.hitAt = nowMs;
    this.impactSpeed = impactSpeed;

    group.updateWorldMatrix(true, false);
    this.particles = REST_LOCAL.map((local) => {
      const pos = local.clone().applyMatrix4(group.matrixWorld);
      return { pos, prev: pos.clone() };
    });

    const power = THREE.MathUtils.clamp(impactSpeed * 0.6, 3, 16);
    const dir = impactDir.clone().normalize();
    const lift = 1.8 + impactSpeed * 0.14;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const upper = i <= 6 ? 1 : 0.72;
      const jitter = 0.85 + Math.random() * 0.3;
      p.prev.x = p.pos.x - dir.x * power * upper * jitter;
      p.prev.y = p.pos.y - (dir.y * power * upper + lift * (0.55 + Math.random() * 0.5));
      p.prev.z = p.pos.z - dir.z * power * upper * jitter;
    }

    this.restLengths = BONES.map(([a, b]) => REST_LOCAL[a].distanceTo(REST_LOCAL[b]));

    rig.head.visible = true;
    rig.leftArm.visible = true;
    rig.rightArm.visible = true;
    rig.leftLeg.visible = true;
    rig.rightLeg.visible = true;
  }

  applyVehicleForce(
    vehicleX: number,
    vehicleZ: number,
    vehicleVx: number,
    vehicleVz: number,
    halfWidth: number,
    halfLength: number,
    dt: number
  ): boolean {
    const speed = Math.hypot(vehicleVx, vehicleVz);
    if (speed < 0.35 || !this.active) return false;
    let touched = false;
    const push = Math.min(14, speed * 2.2) * dt;

    for (const p of this.particles) {
      const dx = p.pos.x - vehicleX;
      const dz = p.pos.z - vehicleZ;
      if (Math.abs(dx) > halfWidth + 0.4 || Math.abs(dz) > halfLength + 0.4) continue;
      touched = true;
      const awayX = Math.abs(dx) > 0.02 ? Math.sign(dx) : Math.sign(vehicleVx || 1);
      const awayZ = Math.abs(dz) > 0.02 ? Math.sign(dz) : Math.sign(vehicleVz || 1);
      p.prev.x -= (awayX * 0.55 + vehicleVx * 0.4) * push;
      p.prev.y -= 1.35 * push;
      p.pos.y = Math.max(p.pos.y, this.group.position.y);
      p.prev.z -= (awayZ * 0.55 + vehicleVz * 0.4) * push;
    }
    return touched;
  }

  step(dt: number, world: RagdollWorldSampler) {
    if (!this.active) return;
    const sub = Math.min(dt, 0.033);
    const g = GRAVITY * sub * sub;

    for (const p of this.particles) {
      const vx = (p.pos.x - p.prev.x) * AIR_DAMPING;
      const vy = (p.pos.y - p.prev.y) * AIR_DAMPING;
      const vz = (p.pos.z - p.prev.z) * AIR_DAMPING;
      p.prev.copy(p.pos);
      p.pos.x += vx;
      p.pos.y += vy + g;
      p.pos.z += vz;
    }

    for (let iter = 0; iter < CONSTRAINT_ITERATIONS; iter++) {
      for (let b = 0; b < BONES.length; b++) {
        const [ai, bi] = BONES[b];
        const a = this.particles[ai];
        const c = this.particles[bi];
        const dx = c.pos.x - a.pos.x;
        const dy = c.pos.y - a.pos.y;
        const dz = c.pos.z - a.pos.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        const diff = (dist - this.restLengths[b]) / dist;
        const wA = ai === 1 || ai === 2 ? 0.35 : 0.5;
        const wB = bi === 1 || bi === 2 ? 0.35 : 0.5;
        a.pos.x += dx * diff * wA;
        a.pos.y += dy * diff * wA;
        a.pos.z += dz * diff * wA;
        c.pos.x -= dx * diff * wB;
        c.pos.y -= dy * diff * wB;
        c.pos.z -= dz * diff * wB;
      }

      for (const p of this.particles) {
        const gy = world.groundY(p.pos.z) + 0.045;
        if (p.pos.y < gy) {
          p.pos.y = gy;
          p.prev.x = p.pos.x - (p.pos.x - p.prev.x) * GROUND_FRICTION;
          p.prev.z = p.pos.z - (p.pos.z - p.prev.z) * GROUND_FRICTION;
          if (p.prev.y > p.pos.y) p.prev.y = p.pos.y;
        }
        const roadX = world.roadX(p.pos.z);
        const lateral = p.pos.x - roadX;
        if (Math.abs(lateral) > MAX_LATERAL_OFFSET) {
          const clamped = roadX + Math.sign(lateral) * MAX_LATERAL_OFFSET;
          p.prev.x += clamped - p.pos.x;
          p.pos.x = clamped;
        }
      }
    }
  }

  applyToRig() {
    if (!this.active) return;
    const pelvis = this.particles[2].pos;
    const chest = this.particles[1].pos;
    const head = this.particles[0].pos;

    this.group.position.set(pelvis.x, pelvis.y - 0.78, pelvis.z);

    const facingX = chest.x - pelvis.x;
    const facingZ = chest.z - pelvis.z;
    if (facingX * facingX + facingZ * facingZ > 1e-6) {
      this.group.rotation.y = Math.atan2(facingX, facingZ);
    }

    this.tmpDir.copy(chest).sub(pelvis);
    const torsoLen = this.tmpDir.length();
    if (torsoLen > 1e-5) {
      this.tmpDir.multiplyScalar(1 / torsoLen);
      const yaw = this.group.rotation.y;
      const sinY = Math.sin(yaw);
      const cosY = Math.cos(yaw);
      const localX = this.tmpDir.x * cosY - this.tmpDir.z * sinY;
      const localZ = this.tmpDir.x * sinY + this.tmpDir.z * cosY;
      const targetPitch = Math.atan2(localZ, Math.max(0.18, this.tmpDir.y)) * 0.9;
      const targetRoll = -Math.atan2(localX, Math.max(0.18, this.tmpDir.y)) * 0.9;
      this.group.rotation.x = THREE.MathUtils.lerp(
        this.group.rotation.x,
        THREE.MathUtils.clamp(targetPitch, -1.35, 1.35),
        0.4
      );
      this.group.rotation.z = THREE.MathUtils.lerp(
        this.group.rotation.z,
        THREE.MathUtils.clamp(targetRoll, -1.35, 1.35),
        0.4
      );
    }

    this.group.updateMatrixWorld(true);

    this.tmpLocal.copy(head);
    this.group.worldToLocal(this.tmpLocal);
    const hx = this.tmpLocal.x;
    const hy = this.tmpLocal.y - 1.38;
    const hz = this.tmpLocal.z;
    this.rig.head.rotation.y = Math.atan2(hx, Math.max(0.12, 0.2 + hz)) * 0.45;
    this.rig.head.rotation.x = THREE.MathUtils.clamp(-Math.atan2(hz, 0.28), -0.75, 0.75);
    this.rig.head.rotation.z = THREE.MathUtils.clamp(Math.atan2(hx, 0.32), -0.65, 0.65);
    if (hy < -0.25) this.rig.head.rotation.x *= 0.5;

    this.aimLimb(this.rig.leftArm, 3, 4);
    this.aimLimb(this.rig.rightArm, 5, 6);
    this.aimLimb(this.rig.leftLeg, 7, 8);
    this.aimLimb(this.rig.rightLeg, 9, 10);
  }

  private aimLimb(pivot: THREE.Object3D, rootIdx: number, endIdx: number) {
    const root = this.particles[rootIdx].pos;
    const end = this.particles[endIdx].pos;
    this.tmpDir.copy(end).sub(root);
    if (this.tmpDir.lengthSq() < 1e-8) return;
    this.tmpDir.normalize();

    this.group.getWorldQuaternion(this.tmpQuat).invert();
    this.tmpDir.applyQuaternion(this.tmpQuat);
    if (this.tmpDir.lengthSq() < 1e-8) return;
    this.tmpDir.normalize();

    const q = new THREE.Quaternion().setFromUnitVectors(this.tmpFrom, this.tmpDir);
    pivot.quaternion.copy(q);
  }

  dispose() {
    this.active = false;
  }
}
