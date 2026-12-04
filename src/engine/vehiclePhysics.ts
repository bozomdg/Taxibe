import * as THREE from 'three';
import { TaxibeLine, TaxibeVehicleSpec } from '../data/madagascarData';

export type GearLabel = 'R' | 'N' | '1' | '2' | '3' | '4' | '5';

export interface VehiclePhysicsState {
  z: number;
  laneOffset: number;
  /** Direction along the route: 1 = Aller (0 -> routeLength), -1 = Retour (routeLength -> 0) */
  routeDir: 1 | -1;
  /** Heading relative to road tangent (radians, + = turning left relative to travel direction) */
  headingRel: number;
  /** Vehicle-frame forward velocity (m/s) */
  vForward: number;
  /** Vehicle-frame lateral velocity (m/s) */
  vLateral: number;
  /** Yaw angular velocity (rad/s) */
  yawRate: number;
  /** Current front wheel steering angle (radians) */
  steerAngle: number;
  /** Current wheel spin angle (radians) */
  wheelSpin: number;

  /** Drivetrain */
  gear: GearLabel;
  gearIndex: number; // -1 = R, 0 = N, 1..5 = gears
  rpm: number;

  /** 4-corner suspension state: [FL, FR, RL, RR] */
  cornerDisp: [number, number, number, number];
  cornerVel: [number, number, number, number];
  wheelTravel: [number, number, number, number];

  /** Resulting sprung chassis body dynamics */
  chassisHeave: number;
  chassisPitch: number;
  chassisRoll: number;

  /** Telemetry extras */
  lateralG: number;
  roadGradePercent: number;
  surfaceType: 'asphalt' | 'cobble' | 'laterite';
  suspensionHealth: number;
  fuelPercent: number;
  isReversing: boolean;
  isDrifting: boolean;

  /** Delayed driver reaction state (alcohol effect) */
  delayedSteerInput: number;
  delayedThrottle: number;
  delayedBrake: number;
}

export interface PhysicsInputs {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
  intoxication?: number;
}

export interface PotholeCollider {
  zPos: number;
  xPos: number;
  radius: number;
  lastHitTime: number;
}

export interface RoadQuery {
  getRoadX: (z: number) => number;
  getRoadY: (z: number) => number;
  getRoadSlopeX: (z: number) => number;
  getRoadCurvature: (z: number) => number;
}

const GEAR_RATIOS = [0, 3.85, 2.35, 1.56, 1.12, 0.86];
const FINAL_DRIVE = 4.15;
const IDLE_RPM = 780;
const REDLINE_RPM = 4200;

export function createInitialPhysicsState(startZ = 40, startLane = -2.6): VehiclePhysicsState {
  return {
    z: startZ,
    laneOffset: startLane,
    routeDir: 1,
    headingRel: 0,
    vForward: 0,
    vLateral: 0,
    yawRate: 0,
    steerAngle: 0,
    wheelSpin: 0,
    gear: 'N',
    gearIndex: 0,
    rpm: IDLE_RPM,
    cornerDisp: [0, 0, 0, 0],
    cornerVel: [0, 0, 0, 0],
    wheelTravel: [0, 0, 0, 0],
    chassisHeave: 0,
    chassisPitch: 0,
    chassisRoll: 0,
    lateralG: 0,
    roadGradePercent: 0,
    surfaceType: 'asphalt',
    suspensionHealth: 100,
    fuelPercent: 96,
    isReversing: false,
    isDrifting: false,
    delayedSteerInput: 0,
    delayedThrottle: 0,
    delayedBrake: 0
  };
}

function dieselTorqueCurve(rpm: number): number {
  if (rpm < 900) return 0.72;
  if (rpm < 1800) return 0.72 + ((rpm - 900) / 900) * 0.34;
  if (rpm <= 2900) return 1.06;
  return Math.max(0.45, 1.06 - ((rpm - 2900) / 1400) * 0.55);
}

export interface StepResult {
  hitLavakaSeverity: number;
  hitCurb: boolean;
  roadPitch: number;
  roadYaw: number;
}

export function stepVehiclePhysics(
  state: VehiclePhysicsState,
  inputs: PhysicsInputs,
  vehicle: TaxibeVehicleSpec,
  line: TaxibeLine,
  road: RoadQuery,
  potholes: PotholeCollider[],
  passengersOnBoard: number,
  wheelBase: number,
  trackWidth: number,
  wheelRadius: number,
  dt: number,
  nowMs: number
): StepResult {
  const subSteps = 2;
  const subDt = Math.min(dt, 0.05) / subSteps;

  let hitLavakaSeverity = 0;
  let hitCurb = false;

  const isCobbleLine = line.id === 'ligne-194';
  const maxSpeedMs = vehicle.maxSpeedKmh / 3.6;

  const baseMass =
    vehicle.id === 'mazda-bongo' ? 1850 : vehicle.id === 'mercedes-307d' ? 2550 : 2350;
  const cargoMass = vehicle.roofRackItems ? 320 : 120;
  const totalMass = baseMass + passengersOnBoard * 72 + cargoMass;
  const loadRatio = totalMass / baseMass;

  const springK =
    (vehicle.id === 'mercedes-307d' ? 38 : vehicle.id === 'mazda-bongo' ? 48 : 42) *
    vehicle.suspension;
  const damperC = 6.8 + vehicle.suspension * 1.8;

  let roadPitch = 0;
  let roadYaw = 0;

  for (let s = 0; s < subSteps; s++) {
    const dir = state.routeDir;

    // 1. Géométrie de la route selon le sens de circulation (Aller = +1, Retour = -1)
    const yBack = road.getRoadY(state.z - 1.5 * dir);
    const yFront = road.getRoadY(state.z + 1.5 * dir);
    const slopeDy = (yFront - yBack) / 3.0;
    roadPitch = -Math.atan2(slopeDy, 1);

    const slopeX = road.getRoadSlopeX(state.z);
    roadYaw = dir === 1 ? Math.atan2(slopeX, 1) : Math.atan2(-slopeX, -1);
    const roadCurvature = road.getRoadCurvature(state.z);

    state.roadGradePercent = Math.round(slopeDy * 100);

    // 2. Détection du revêtement
    const absLane = Math.abs(state.laneOffset);
    if (absLane > 5.45) {
      state.surfaceType = 'laterite';
    } else if (isCobbleLine) {
      state.surfaceType = 'cobble';
    } else {
      state.surfaceType = 'asphalt';
    }

    const surfaceGrip =
      state.surfaceType === 'asphalt' ? 1.0 : state.surfaceType === 'cobble' ? 0.88 : 0.68;
    const rollingDragCoeff =
      state.surfaceType === 'asphalt' ? 0.015 : state.surfaceType === 'cobble' ? 0.024 : 0.068;

    // 3. Effet de l'alcool : temps de réaction retardé + embardées involontaires
    const drunkRatio = THREE.MathUtils.clamp((inputs.intoxication ?? 0) / 100, 0, 1);
    const reactionSpeed = THREE.MathUtils.lerp(28, 3.2, drunkRatio * drunkRatio);

    const rawSteer = (inputs.left ? 1 : 0) - (inputs.right ? 1 : 0);
    state.delayedSteerInput = THREE.MathUtils.lerp(
      state.delayedSteerInput,
      rawSteer,
      Math.min(1, subDt * reactionSpeed)
    );
    state.delayedThrottle = THREE.MathUtils.lerp(
      state.delayedThrottle,
      inputs.throttle ? 1 : 0,
      Math.min(1, subDt * reactionSpeed)
    );
    state.delayedBrake = THREE.MathUtils.lerp(
      state.delayedBrake,
      inputs.brake ? 1 : 0,
      Math.min(1, subDt * reactionSpeed)
    );

    const effectiveThrottle = state.delayedThrottle > 0.45;
    const effectiveBrake = state.delayedBrake > 0.45;

    let drunkSwerve = 0;
    if (drunkRatio > 0.15 && Math.abs(state.vForward) > 1.2) {
      const tSec = nowMs * 0.001;
      const intensity = (drunkRatio - 0.15) / 0.85;
      drunkSwerve =
        (Math.sin(tSec * 1.45) * 0.65 + Math.sin(tSec * 3.1 + 1.2) * 0.35) *
        0.55 *
        intensity;
    }

    const steerInput = THREE.MathUtils.clamp(state.delayedSteerInput + drunkSwerve, -1, 1);
    const speedFactor = Math.min(1, Math.abs(state.vForward) / maxSpeedMs);
    const maxSteerAngle =
      THREE.MathUtils.lerp(0.42, 0.13, Math.pow(speedFactor, 0.75)) *
      (0.92 + vehicle.handling * 0.1);
    const targetSteer = steerInput * maxSteerAngle;
    const steerRate = steerInput !== 0 ? 4.8 : 8.5;
    state.steerAngle = THREE.MathUtils.lerp(state.steerAngle, targetSteer, subDt * steerRate);

    // 4. Marche arrière & Boîte automatique 5 rapports
    const wantsReverse = effectiveBrake && state.vForward <= 0.45;
    if (wantsReverse && state.fuelPercent > 0) {
      state.isReversing = true;
      state.gearIndex = -1;
      state.gear = 'R';
    } else if (state.vForward > 0.6 || (effectiveThrottle && state.vForward >= -0.2)) {
      state.isReversing = false;
    }

    if (!state.isReversing) {
      if (Math.abs(state.vForward) < 0.25 && !effectiveThrottle) {
        state.gearIndex = 0;
        state.gear = 'N';
      } else {
        if (state.gearIndex <= 0) state.gearIndex = 1;
        const wheelSpeedRpm = (Math.abs(state.vForward) / (2 * Math.PI * wheelRadius)) * 60;
        const currentRpm = Math.max(
          IDLE_RPM,
          wheelSpeedRpm * GEAR_RATIOS[state.gearIndex] * FINAL_DRIVE
        );
        if (currentRpm > 3350 && state.gearIndex < 5) {
          state.gearIndex += 1;
        } else if (currentRpm < 1350 && state.gearIndex > 1) {
          state.gearIndex -= 1;
        }
        state.gear = String(state.gearIndex) as GearLabel;
      }
    }

    const wheelRpm = (Math.abs(state.vForward) / (2 * Math.PI * wheelRadius)) * 60;
    const activeRatio =
      state.gearIndex === -1 ? 3.6 : state.gearIndex === 0 ? 0 : GEAR_RATIOS[state.gearIndex];
    const targetRpm =
      state.gearIndex === 0
        ? IDLE_RPM + (effectiveThrottle ? 1800 : 0)
        : Math.min(REDLINE_RPM, Math.max(IDLE_RPM, wheelRpm * activeRatio * FINAL_DRIVE));
    state.rpm = THREE.MathUtils.lerp(state.rpm, targetRpm, subDt * 12);

    // 5. Forces longitudinales
    let fDrive = 0;
    const baseEngineForce = 16500 * vehicle.acceleration;

    if (state.isReversing && effectiveBrake && state.fuelPercent > 0) {
      const revLimit = -5.5;
      if (state.vForward > revLimit) {
        fDrive = -baseEngineForce * 0.55;
      }
    } else if (effectiveThrottle && state.fuelPercent > 0) {
      if (state.vForward < 0) {
        fDrive = 28000;
      } else if (state.vForward < maxSpeedMs) {
        const gearMult = activeRatio > 0 ? Math.min(1.45, activeRatio / 1.85) : 1.0;
        const torqueMult = dieselTorqueCurve(state.rpm);
        const speedLimiter = THREE.MathUtils.clamp((maxSpeedMs - state.vForward) / 2.8, 0, 1);
        fDrive = baseEngineForce * gearMult * torqueMult * speedLimiter;
      }
    }

    let fBrake = 0;
    if (!state.isReversing && effectiveBrake && state.vForward > 0.05) {
      fBrake = -34000 * surfaceGrip;
    } else if (inputs.handbrake) {
      fBrake = -Math.sign(state.vForward || 1) * 26000 * surfaceGrip;
    }

    const fGravity = -totalMass * 9.81 * Math.sin(Math.atan(slopeDy)) * Math.cos(state.headingRel);
    const fAero = -0.5 * 1.225 * 4.6 * 0.68 * state.vForward * Math.abs(state.vForward);
    const fRolling =
      -totalMass *
      9.81 *
      rollingDragCoeff *
      Math.sign(state.vForward) *
      (Math.abs(state.vForward) > 0.05 ? 1 : 0);
    const fEngineBrake =
      !effectiveThrottle && !state.isReversing && Math.abs(state.vForward) > 0.2
        ? -1400 * Math.sign(state.vForward)
        : 0;

    const accelLong = (fDrive + fBrake + fGravity + fAero + fRolling + fEngineBrake) / totalMass;
    const prevV = state.vForward;
    state.vForward += accelLong * subDt;

    if (
      !effectiveThrottle &&
      !effectiveBrake &&
      Math.abs(state.vForward) < 0.08 &&
      Math.abs(slopeDy) < 0.03
    ) {
      state.vForward = 0;
    }
    if (prevV > 0 && state.vForward < 0 && !state.isReversing) {
      state.vForward = 0;
    }

    // 6. Adhérence latérale & dynamique anti-drift (train arrière jumelé stable)
    const absV = Math.abs(state.vForward);
    const halfWB = wheelBase * 0.5;
    let latAccel = 0;

    if (absV > 0.35) {
      const signV = Math.sign(state.vForward);
      const vFrontLat = state.vLateral + state.yawRate * halfWB;
      const vRearLat = state.vLateral - state.yawRate * halfWB;

      const alphaFront = Math.atan2(vFrontLat, absV) - state.steerAngle * signV;
      const alphaRear = Math.atan2(vRearLat, absV);

      const corneringStiffF = 135000 * vehicle.handling * surfaceGrip;
      const corneringStiffR = (inputs.handbrake ? 22000 : 175000) * surfaceGrip;

      const maxAxleGrip = totalMass * 9.81 * 0.85 * surfaceGrip;
      const fyFront = THREE.MathUtils.clamp(-corneringStiffF * alphaFront, -maxAxleGrip, maxAxleGrip);
      const fyRear = THREE.MathUtils.clamp(-corneringStiffR * alphaRear, -maxAxleGrip, maxAxleGrip);

      const totalLatForce = fyFront + fyRear;
      latAccel = totalLatForce / totalMass;
      state.vLateral += (latAccel - state.vForward * state.yawRate) * subDt;

      const lateralGripDamp = inputs.handbrake ? 1.8 : 11.5 * surfaceGrip;
      state.vLateral *= Math.exp(-lateralGripDamp * subDt);

      const yawInertia = totalMass * (wheelBase * wheelBase + trackWidth * trackWidth) * 0.22;
      const yawTorque = halfWB * fyFront - halfWB * fyRear;
      state.yawRate += (yawTorque / yawInertia) * subDt;
      state.yawRate *= Math.exp(-5.5 * subDt);

      const turnRadiusCurvature = Math.tan(state.steerAngle) / wheelBase;
      const corneringLatG = (state.vForward * state.vForward * turnRadiusCurvature) / 9.81;
      state.lateralG = THREE.MathUtils.lerp(state.lateralG, corneringLatG, subDt * 10);

      state.isDrifting = inputs.handbrake && Math.abs(state.vLateral) > 1.2 && absV > 6;
    } else {
      state.vLateral *= Math.exp(-16 * subDt);
      state.yawRate *= Math.exp(-16 * subDt);
      state.lateralG = THREE.MathUtils.lerp(state.lateralG, 0, subDt * 10);
      state.isDrifting = false;
    }

    // 7. Intégration de la position dans le repère de la route
    const cosH = Math.cos(state.headingRel);
    const sinH = Math.sin(state.headingRel);

    const worldForwardSpeed = state.vForward * cosH - state.vLateral * sinH;
    const worldLaneSpeed = state.vForward * sinH + state.vLateral * cosH;

    state.z += dir * worldForwardSpeed * subDt;
    state.laneOffset += dir * worldLaneSpeed * subDt;
    state.headingRel += (state.yawRate - dir * worldForwardSpeed * roadCurvature) * subDt;
    state.headingRel = THREE.MathUtils.clamp(state.headingRel, -0.95, 0.95);

    const maxLane = 6.2;
    if (Math.abs(state.laneOffset) > maxLane) {
      const sideSign = Math.sign(state.laneOffset);
      state.laneOffset = sideSign * maxLane;
      if (Math.abs(worldLaneSpeed) > 1.2) {
        hitCurb = true;
        const hitLeftSide = sideSign * dir > 0;
        if (hitLeftSide) {
          state.cornerVel[0] += 1.6;
          state.cornerVel[2] += 1.4;
        } else {
          state.cornerVel[1] += 1.6;
          state.cornerVel[3] += 1.4;
        }
      }
      state.vLateral *= -0.15;
      state.headingRel *= 0.45;
      state.vForward *= 0.96;
    }

    state.wheelSpin += (state.vForward / wheelRadius) * subDt;

    const fuelBurn = (0.0012 + (effectiveThrottle ? (state.rpm / 3500) * 0.0045 : 0)) * subDt;
    state.fuelPercent = Math.max(0, state.fuelPercent - fuelBurn * 100 * 0.08);

    // 8. Suspensions indépendantes aux 4 roues + Lavaka
    const halfT = trackWidth * 0.5;
    const wheelOffsets: [number, number][] = [
      [state.laneOffset + halfT * dir, state.z + halfWB * dir],
      [state.laneOffset - halfT * dir, state.z + halfWB * dir],
      [state.laneOffset + halfT * dir, state.z - halfWB * dir],
      [state.laneOffset - halfT * dir, state.z - halfWB * dir]
    ];

    for (const ph of potholes) {
      if (Math.abs(state.z - ph.zPos) > 5.0) continue;
      if (nowMs - ph.lastHitTime < 900) continue;

      for (let w = 0; w < 4; w++) {
        const [wx, wz] = wheelOffsets[w];
        const d = Math.hypot(wx - ph.xPos, wz - ph.zPos);
        if (d < ph.radius * 0.95) {
          ph.lastHitTime = nowMs;
          const impactSpeed = Math.abs(state.vForward) * 3.6;
          const impulse = THREE.MathUtils.clamp(impactSpeed / 22, 0.6, 3.6);
          state.cornerVel[w] += impulse;
          state.cornerVel[w ^ 1] += impulse * 0.25;

          if (impactSpeed > 26) {
            hitLavakaSeverity = Math.max(hitLavakaSeverity, impulse);
            const dmg = Math.max(1, Math.round((impactSpeed - 24) / 14 / vehicle.suspension));
            state.suspensionHealth = Math.max(0, state.suspensionHealth - dmg);
          }
          break;
        }
      }
    }

    const roughnessAmp =
      state.surfaceType === 'laterite' ? 0.032 : state.surfaceType === 'cobble' ? 0.011 : 0.002;
    for (let w = 0; w < 4; w++) {
      const phase = state.z * 2.1 + w * 1.7;
      const roadBump =
        Math.sin(phase) * Math.cos(phase * 0.43) * roughnessAmp * Math.min(1, absV / 4);
      const springForce =
        -springK * (state.cornerDisp[w] - roadBump) - damperC * state.cornerVel[w];
      state.cornerVel[w] += springForce * subDt;
      state.cornerDisp[w] += state.cornerVel[w] * subDt;
      state.cornerDisp[w] = THREE.MathUtils.clamp(state.cornerDisp[w], -0.22, 0.22);
      state.wheelTravel[w] = roadBump * 0.7 - state.cornerDisp[w] * 0.35;
    }

    const staticSag = -0.028 * (loadRatio - 1.0);
    const avgDisp =
      (state.cornerDisp[0] + state.cornerDisp[1] + state.cornerDisp[2] + state.cornerDisp[3]) * 0.25;
    const frontAvg = (state.cornerDisp[0] + state.cornerDisp[1]) * 0.5;
    const rearAvg = (state.cornerDisp[2] + state.cornerDisp[3]) * 0.5;
    const leftAvg = (state.cornerDisp[0] + state.cornerDisp[2]) * 0.5;
    const rightAvg = (state.cornerDisp[1] + state.cornerDisp[3]) * 0.5;

    const targetPitch =
      (rearAvg - frontAvg) * 0.18 + THREE.MathUtils.clamp(-accelLong * 0.0045, -0.045, 0.045);
    const targetRoll =
      (rightAvg - leftAvg) * 0.22 +
      THREE.MathUtils.clamp(-state.lateralG * 0.14 * (0.85 + loadRatio * 0.25), -0.11, 0.11);

    state.chassisHeave = THREE.MathUtils.lerp(state.chassisHeave, staticSag + avgDisp, subDt * 18);
    state.chassisPitch = THREE.MathUtils.lerp(state.chassisPitch, targetPitch, subDt * 12);
    state.chassisRoll = THREE.MathUtils.lerp(state.chassisRoll, targetRoll, subDt * 12);
  }

  return {
    hitLavakaSeverity,
    hitCurb,
    roadPitch,
    roadYaw
  };
}