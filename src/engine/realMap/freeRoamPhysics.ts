import * as THREE from 'three';
import type { TaxibeVehicleSpec } from '../../data/madagascarData';
import type { GearLabel } from '../vehiclePhysics';
import type { CollisionResult } from './geometryUtils';
import type { DriveSurface } from './buildSectorWorld';

/**
 * Physique « conduite libre » en repère monde pour la carte réelle.
 * Cap : avant = (sin h, cos h) dans le plan (x, z) ; h croissant = virage à gauche.
 * Même boîte auto 5 rapports et même couple diesel que le mode ligne.
 */
export interface FreeRoamState {
  x: number;
  z: number;
  y: number;
  heading: number;
  vx: number;
  vz: number;
  /** Vitesse longitudinale signée (m/s) */
  speed: number;
  yawRate: number;
  steer: number;
  /** Inclinaison du sol sous le véhicule (rad) */
  groundPitch: number;
  groundRoll: number;
  /** Mouvements de caisse (suspension) */
  bodyPitch: number;
  bodyRoll: number;
  wheelSpin: number;
  gearIndex: number;
  gear: GearLabel;
  rpm: number;
  isReversing: boolean;
  isDrifting: boolean;
  surface: DriveSurface;
  gradePercent: number;
  /** Vitesse d'impact du dernier choc (m/s), remise à 0 par l'appelant */
  impact: number;
  hitBoundary: boolean;
}

export interface FreeRoamInputs {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
}

export interface FreeRoamEnv {
  heightAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): DriveSurface;
  pushCircle(x: number, z: number, r: number): CollisionResult;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export interface VehicleDims {
  wheelBase: number;
  trackWidth: number;
  wheelRadius: number;
  /** Demi-longueur de caisse (m) */
  halfLength: number;
  /** Demi-largeur de caisse (m) */
  halfWidth: number;
}

const GEAR_RATIOS = [0, 3.85, 2.35, 1.56, 1.12, 0.86];
const FINAL_DRIVE = 4.15;
const IDLE_RPM = 780;
const REDLINE_RPM = 4200;
const GRIP: Record<DriveSurface, number> = { asphalt: 1, cobble: 0.88, laterite: 0.7 };
const ROLLING: Record<DriveSurface, number> = { asphalt: 0.015, cobble: 0.024, laterite: 0.05 };

export function createFreeRoamState(x: number, z: number, heading: number): FreeRoamState {
  return {
    x,
    z,
    y: 0,
    heading,
    vx: 0,
    vz: 0,
    speed: 0,
    yawRate: 0,
    steer: 0,
    groundPitch: 0,
    groundRoll: 0,
    bodyPitch: 0,
    bodyRoll: 0,
    wheelSpin: 0,
    gearIndex: 0,
    gear: 'N',
    rpm: IDLE_RPM,
    isReversing: false,
    isDrifting: false,
    surface: 'asphalt',
    gradePercent: 0,
    impact: 0,
    hitBoundary: false
  };
}

function torqueCurve(rpm: number): number {
  if (rpm < 900) return 0.72;
  if (rpm < 1800) return 0.72 + ((rpm - 900) / 900) * 0.34;
  if (rpm <= 2900) return 1.06;
  return Math.max(0.45, 1.06 - ((rpm - 2900) / 1400) * 0.55);
}

/** Pose le véhicule sur le relief (altitude, tangage, roulis) */
export function settleOnGround(s: FreeRoamState, env: FreeRoamEnv, dims: VehicleDims): void {
  const fx = Math.sin(s.heading);
  const fz = Math.cos(s.heading);
  const lx = fz;
  const lz = -fx;
  const hb = dims.wheelBase / 2;
  const ht = dims.trackWidth / 2;
  const hFL = env.heightAt(s.x + fx * hb + lx * ht, s.z + fz * hb + lz * ht);
  const hFR = env.heightAt(s.x + fx * hb - lx * ht, s.z + fz * hb - lz * ht);
  const hRL = env.heightAt(s.x - fx * hb + lx * ht, s.z - fz * hb + lz * ht);
  const hRR = env.heightAt(s.x - fx * hb - lx * ht, s.z - fz * hb - lz * ht);
  s.y = (hFL + hFR + hRL + hRR) / 4 + 0.07;
  s.groundPitch = Math.atan2((hFL + hFR - hRL - hRR) / 2, dims.wheelBase);
  s.groundRoll = Math.atan2((hFL + hRL - hFR - hRR) / 2, dims.trackWidth);
}

export function stepFreeRoam(
  s: FreeRoamState,
  inputs: FreeRoamInputs,
  vehicle: TaxibeVehicleSpec,
  dims: VehicleDims,
  env: FreeRoamEnv,
  dt: number
): void {
  const subSteps = 3;
  const h = Math.min(dt, 0.05) / subSteps;
  const maxSpeed = vehicle.maxSpeedKmh / 3.6;
  const mass = (vehicle.id === 'mazda-bongo' ? 1850 : vehicle.id === 'mercedes-307d' ? 2550 : 2350) + 700;
  const halfWB = dims.wheelBase / 2;
  s.hitBoundary = false;

  for (let step = 0; step < subSteps; step++) {
    const fx = Math.sin(s.heading);
    const fz = Math.cos(s.heading);
    const lx = fz;
    const lz = -fx;

    // 1. Décomposition de la vitesse monde dans le repère du véhicule
    let vF = s.vx * fx + s.vz * fz;
    let vL = s.vx * lx + s.vz * lz;

    s.surface = env.surfaceAt(s.x, s.z);
    const grip = GRIP[s.surface];

    // 2. Pente réelle sous les essieux
    const hFront = env.heightAt(s.x + fx * halfWB, s.z + fz * halfWB);
    const hRear = env.heightAt(s.x - fx * halfWB, s.z - fz * halfWB);
    const grade = (hFront - hRear) / dims.wheelBase;
    s.gradePercent = Math.round(grade * 100);

    // 3. Direction (moins de braquage à haute vitesse)
    const steerInput = (inputs.left ? 1 : 0) - (inputs.right ? 1 : 0);
    const speedFactor = Math.min(1, Math.abs(vF) / maxSpeed);
    const maxSteer = THREE.MathUtils.lerp(0.58, 0.13, Math.pow(speedFactor, 0.7)) * (0.92 + vehicle.handling * 0.1);
    s.steer = THREE.MathUtils.lerp(s.steer, steerInput * maxSteer, Math.min(1, h * (steerInput !== 0 ? 5 : 8.5)));

    // 4. Boîte automatique & marche arrière
    if (inputs.brake && vF <= 0.45) {
      s.isReversing = true;
      s.gearIndex = -1;
      s.gear = 'R';
    } else if (vF > 0.6 || (inputs.throttle && vF >= -0.2)) {
      s.isReversing = false;
    }
    if (!s.isReversing) {
      if (Math.abs(vF) < 0.25 && !inputs.throttle) {
        s.gearIndex = 0;
        s.gear = 'N';
      } else {
        if (s.gearIndex <= 0) s.gearIndex = 1;
        const wheelRpm = (Math.abs(vF) / (2 * Math.PI * dims.wheelRadius)) * 60;
        const rpmNow = wheelRpm * GEAR_RATIOS[s.gearIndex] * FINAL_DRIVE;
        if (rpmNow > 3350 && s.gearIndex < 5) s.gearIndex++;
        else if (rpmNow < 1350 && s.gearIndex > 1) s.gearIndex--;
        s.gear = String(s.gearIndex) as GearLabel;
      }
    }
    const ratio = s.gearIndex === -1 ? 3.6 : s.gearIndex === 0 ? 0 : GEAR_RATIOS[s.gearIndex];
    const wheelRpm = (Math.abs(vF) / (2 * Math.PI * dims.wheelRadius)) * 60;
    const targetRpm =
      s.gearIndex === 0
        ? IDLE_RPM + (inputs.throttle ? 1800 : 0)
        : Math.min(REDLINE_RPM, Math.max(IDLE_RPM, wheelRpm * ratio * FINAL_DRIVE));
    s.rpm = THREE.MathUtils.lerp(s.rpm, targetRpm, h * 12);

    // 5. Forces longitudinales
    const engine = 16500 * vehicle.acceleration;
    let fDrive = 0;
    if (s.isReversing && inputs.brake) {
      if (vF > -5.5) fDrive = -engine * 0.55;
    } else if (inputs.throttle) {
      if (vF < 0) fDrive = 28000;
      else if (vF < maxSpeed) {
        const gearMult = ratio > 0 ? Math.min(1.45, ratio / 1.85) : 1;
        fDrive = engine * gearMult * torqueCurve(s.rpm) * THREE.MathUtils.clamp((maxSpeed - vF) / 2.8, 0, 1);
      }
    }
    let fBrake = 0;
    if (!s.isReversing && inputs.brake && vF > 0.05) fBrake = -34000 * grip;
    else if (inputs.handbrake && Math.abs(vF) > 0.05) fBrake = -Math.sign(vF) * 14000 * grip;
    const fGravity = (-mass * 9.81 * grade) / Math.sqrt(1 + grade * grade);
    const fAero = -0.5 * 1.225 * 4.6 * 0.68 * vF * Math.abs(vF);
    const fRoll = Math.abs(vF) > 0.05 ? -mass * 9.81 * ROLLING[s.surface] * Math.sign(vF) : 0;
    const fEngineBrake = !inputs.throttle && !s.isReversing && Math.abs(vF) > 0.2 ? -1400 * Math.sign(vF) : 0;
    const aLong = (fDrive + fBrake + fGravity + fAero + fRoll + fEngineBrake) / mass;
    const prevVF = vF;
    vF += aLong * h;
    // Frein de parc automatique : à l'arrêt sans gaz, le taxibe tient dans les pentes de Tana
    const reversingOnPurpose = s.isReversing && inputs.brake;
    if (!inputs.throttle && !reversingOnPurpose && Math.abs(vF) < 0.3 && Math.abs(grade) < 0.35) vF = 0;
    if (prevVF > 0 && vF < 0 && !s.isReversing) vF = 0;

    // 6. Adhérence latérale (frein à main = glisse)
    const latGrip = inputs.handbrake ? 1.4 : 9 * grip;
    vL *= Math.exp(-latGrip * h);

    // 7. Lacet : géométrie d'Ackermann bornée par l'adhérence
    let targetYaw = 0;
    if (Math.abs(vF) > 0.3) {
      targetYaw = (vF * Math.tan(s.steer)) / dims.wheelBase;
      const maxYaw = (grip * 9.81 * (inputs.handbrake ? 1.6 : 0.95)) / Math.max(2, Math.abs(vF));
      targetYaw = THREE.MathUtils.clamp(targetYaw * (inputs.handbrake ? 1.35 : 1), -maxYaw, maxYaw);
    }
    s.yawRate = THREE.MathUtils.lerp(s.yawRate, targetYaw, Math.min(1, h * 9));
    s.isDrifting = inputs.handbrake && Math.abs(vL) > 1.2 && Math.abs(vF) > 5;

    // 8. Recomposition dans l'ancien repère, puis rotation de la caisse :
    //    l'écart entre cap et vitesse devient la glisse du pas suivant.
    s.vx = fx * vF + lx * vL;
    s.vz = fz * vF + lz * vL;
    s.heading += s.yawRate * h;

    // 9. Intégration + collisions (3 cercles le long de la caisse)
    s.x += s.vx * h;
    s.z += s.vz * h;
    resolveCollisions(s, env, dims);

    s.speed = s.vx * Math.sin(s.heading) + s.vz * Math.cos(s.heading);
    s.wheelSpin += (s.speed / dims.wheelRadius) * h;

    // 10. Mouvements de caisse, directement en angles Three.js (rotation.x / rotation.z) :
    //     le nez se lève à l'accélération, la caisse penche vers l'extérieur du virage.
    const latAcc = s.speed * s.yawRate;
    s.bodyPitch = THREE.MathUtils.lerp(s.bodyPitch, THREE.MathUtils.clamp(-aLong * 0.0045, -0.05, 0.05), h * 10);
    s.bodyRoll = THREE.MathUtils.lerp(s.bodyRoll, THREE.MathUtils.clamp(latAcc * 0.012, -0.1, 0.1), h * 10);
  }

  settleOnGround(s, env, dims);
}

function resolveCollisions(s: FreeRoamState, env: FreeRoamEnv, dims: VehicleDims): void {
  const fx = Math.sin(s.heading);
  const fz = Math.cos(s.heading);
  const r = dims.halfWidth;
  const offsets = [dims.halfLength - r, 0, -(dims.halfLength - r)];
  for (let pass = 0; pass < 2; pass++) {
    let any = false;
    for (const o of offsets) {
      const cx = s.x + fx * o;
      const cz = s.z + fz * o;
      const res = env.pushCircle(cx, cz, r);
      if (!res.hit) continue;
      any = true;
      s.x += res.x - cx;
      s.z += res.z - cz;
      // Annule la composante de vitesse qui rentre dans le mur (+ petit rebond)
      const vn = s.vx * res.nx + s.vz * res.nz;
      if (vn < 0) {
        s.impact = Math.max(s.impact, -vn);
        s.vx -= vn * res.nx * 1.25;
        s.vz -= vn * res.nz * 1.25;
        s.vx *= 0.85;
        s.vz *= 0.85;
        s.yawRate *= 0.5;
      }
    }
    if (!any) break;
  }

  const b = env.bounds;
  if (s.x < b.minX || s.x > b.maxX || s.z < b.minZ || s.z > b.maxZ) {
    s.hitBoundary = true;
    const nx = s.x < b.minX ? 1 : s.x > b.maxX ? -1 : 0;
    const nz = s.z < b.minZ ? 1 : s.z > b.maxZ ? -1 : 0;
    s.x = THREE.MathUtils.clamp(s.x, b.minX, b.maxX);
    s.z = THREE.MathUtils.clamp(s.z, b.minZ, b.maxZ);
    const vn = s.vx * nx + s.vz * nz;
    if (vn < 0) {
      s.vx -= vn * nx * 1.2;
      s.vz -= vn * nz * 1.2;
    }
  }
}
