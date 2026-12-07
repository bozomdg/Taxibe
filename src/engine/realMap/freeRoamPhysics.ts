import * as THREE from 'three';
import type { TaxibeVehicleSpec } from '../../data/madagascarData';
import {
  BRAKE_DECEL,
  GEAR_RATIOS,
  IDLE_RPM,
  REDLINE_RPM,
  REVERSE_RATIO,
  engineRpm,
  nextGear,
  wheelForce
} from '../drivetrain';
import { CURB_SCRAPE, type GearLabel } from '../vehiclePhysics';
import type { CollisionResult } from './geometryUtils';
import type { DriveSurface } from './buildSectorWorld';

/**
 * Physique « conduite libre » en repère monde pour la carte réelle.
 * Cap : avant = (sin h, cos h) dans le plan (x, z) ; h croissant = virage à gauche.
 * Même moteur, même boîte et mêmes freins que le mode ligne.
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
  manual: boolean;
  gear: GearLabel;
  rpm: number;
  isReversing: boolean;
  /** Frein relâché à l'arrêt : le prochain appui engage la marche arrière */
  reverseReady: boolean;
  isDrifting: boolean;
  surface: DriveSurface;
  gradePercent: number;
  /** Vitesse d'impact du dernier choc (m/s), remise à 0 par l'appelant */
  impact: number;
  hitBoundary: boolean;
}

export interface FreeRoamInputs {
  /** 0..1 : tout ou rien au clavier, dosé à la manette */
  throttle: number;
  brake: number;
  /** 1 = à gauche toute, -1 = à droite */
  steer: number;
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
    manual: false,
    gear: 'N',
    rpm: IDLE_RPM,
    isReversing: false,
    reverseReady: false,
    isDrifting: false,
    surface: 'asphalt',
    gradePercent: 0,
    impact: 0,
    hitBoundary: false
  };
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
    const load = mass * 9.81 * grip;
    const fGravity = (-mass * 9.81 * grade) / Math.sqrt(1 + grade * grade);
    const fAero = -0.5 * 1.225 * 4.6 * 0.68 * vF * Math.abs(vF);
    const fRoll = Math.abs(vF) > 0.05 ? -mass * 9.81 * ROLLING[s.surface] * Math.sign(vF) : 0;

    // 3. Direction (moins de braquage à haute vitesse)
    const speedFactor = Math.min(1, Math.abs(vF) / maxSpeed);
    const maxSteer = THREE.MathUtils.lerp(0.58, 0.13, Math.pow(speedFactor, 0.7)) * (0.92 + vehicle.handling * 0.1);
    s.steer = THREE.MathUtils.lerp(s.steer, inputs.steer * maxSteer, Math.min(1, h * (inputs.steer !== 0 ? 5 : 8.5)));

    // 4. Boîte automatique & marche arrière
    if (!inputs.brake) s.reverseReady = vF <= 0.45;
    if (inputs.brake && s.reverseReady && vF <= 0.45) {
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
        const resist = -(fGravity + fAero + fRoll);
        s.gearIndex = nextGear(Math.max(1, s.gearIndex), vehicle, vF, dims.wheelRadius, load, resist, s.manual);
        s.gear = `${s.manual ? 'M' : ''}${s.gearIndex}` as GearLabel;
      }
    }
    const ratio = s.gearIndex === -1 ? REVERSE_RATIO : GEAR_RATIOS[s.gearIndex];
    const targetRpm =
      s.gearIndex === 0
        ? IDLE_RPM + (inputs.throttle ? 1800 : 0)
        : THREE.MathUtils.clamp(engineRpm(vF, ratio, dims.wheelRadius), IDLE_RPM, REDLINE_RPM);
    s.rpm = THREE.MathUtils.lerp(s.rpm, targetRpm, h * 12);

    // 5. Forces longitudinales
    const engine = wheelForce(vehicle, ratio, vF, dims.wheelRadius, load);
    const brake = mass * BRAKE_DECEL * grip;
    let fDrive = 0;
    if (s.isReversing && inputs.brake) {
      if (vF > -5.5) fDrive = -engine * inputs.brake;
    } else if (inputs.throttle) {
      fDrive = vF < 0 ? brake : engine * inputs.throttle * THREE.MathUtils.clamp(maxSpeed - vF, 0, 1);
    }
    let fBrake = 0;
    if (!s.isReversing && inputs.brake && Math.abs(vF) > 0.05) fBrake = -Math.sign(vF) * brake * inputs.brake;
    else if (inputs.handbrake && Math.abs(vF) > 0.05) fBrake = -Math.sign(vF) * brake * 0.6;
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
        const keep = 1 + (CURB_SCRAPE * vn) / Math.hypot(s.vx, s.vz);
        s.vx = (s.vx - vn * res.nx * 1.25) * keep;
        s.vz = (s.vz - vn * res.nz * 1.25) * keep;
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
