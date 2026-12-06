import * as THREE from 'three';
import { TaxibeLine, TaxibeVehicleSpec } from '../data/madagascarData';
import { HoleImpact, PotholeField, WheelHoleContact } from './road/potholes';
import { type Terminus, clampToTerminus, terminusZoneAt } from './terminus';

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

  /** Roues (masses non suspendues) au contact des nids-de-poule */
  wheels: WheelHoleContact;
}

export interface PhysicsInputs {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
  intoxication?: number;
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
    delayedBrake: 0,
    wheels: new WheelHoleContact()
  };
}

function dieselTorqueCurve(rpm: number): number {
  if (rpm < 900) return 0.72;
  if (rpm < 1800) return 0.72 + ((rpm - 900) / 900) * 0.34;
  if (rpm <= 2900) return 1.06;
  return Math.max(0.45, 1.06 - ((rpm - 2900) / 1400) * 0.55);
}

export interface StepResult {
  /** Plus fort choc de bord de trou pendant le pas (m/s), 0 sinon */
  hitLavakaSeverity: number;
  /** Chocs de roue (bords de trous, chutes, flaques) survenus pendant le pas */
  impacts: HoleImpact[];
  hitCurb: boolean;
  roadPitch: number;
  roadYaw: number;
  /** Terminus où le taxibe vient de faire demi-tour (sens de marche inversé), sinon null */
  flipped: Terminus | null;
}

/** Cap max. par rapport à la route, hors gare routière (on ne fait pas demi-tour en ligne) */
const HEADING_LIMIT = 0.95;
/** Au-delà de ce cap relatif, dans une gare, le taxibe roule dans l'autre sens */
const FLIP_HEADING = 2.3;
const wrapPi = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

/** Part du choc de bord transmise directement à la caisse (silentblocs, pneu dur) */
const IMPACT_TRANSFER = 0.03;
/**
 * Butée de suspension : rapport de masse roue (≈ 60 kg) / (roue + caisse ramenée au coin,
 * ≈ 450 kg). Sert au partage de la quantité de mouvement quand la roue cogne la caisse.
 */
const BUMP_SHARE = 0.12;
/** Amortisseur dégressif : au-delà de ce débattement (m/s) il « s'ouvre » (clapets) */
const DAMPER_KNEE = 0.35;
const DAMPER_HIGH_SLOPE = 0.3;

export function stepVehiclePhysics(
  state: VehiclePhysicsState,
  inputs: PhysicsInputs,
  vehicle: TaxibeVehicleSpec,
  line: TaxibeLine,
  road: RoadQuery,
  holes: PotholeField | null,
  passengersOnBoard: number,
  wheelBase: number,
  trackWidth: number,
  wheelRadius: number,
  dt: number,
  nowMs: number,
  /** Position des roues dans le repère du véhicule [x, z] (AvG, AvD, ArG, ArD) */
  wheelLocal?: ReadonlyArray<readonly [number, number]>,
  /** Gares routières des terminus (rond-point de demi-tour) */
  termini?: readonly Terminus[]
): StepResult {
  const subSteps = 3;
  const subDt = Math.min(dt, 0.05) / subSteps;

  let hitLavakaSeverity = 0;
  let hitCurb = false;
  let flipped: Terminus | null = null;
  const impacts: HoleImpact[] = [];

  /**
   * Choc contre une bordure : (nx, nz) = normale monde vers l'aire praticable. Retire la
   * vitesse qui entre dans la bordure (léger rebond, frottement le long), secoue le coin
   * touché. Renvoie la vitesse d'impact (m/s).
   */
  const wallBounce = (nx: number, nz: number): number => {
    const sx = road.getRoadSlopeX(state.z);
    const yaw = (state.routeDir === 1 ? Math.atan2(sx, 1) : Math.atan2(-sx, -1)) + state.headingRel;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const lx = Math.cos(yaw);
    const lz = -Math.sin(yaw);
    const vx = state.vForward * fx + state.vLateral * lx;
    const vz = state.vForward * fz + state.vLateral * lz;
    const vn = -(vx * nx + vz * nz);
    if (vn <= 0) return 0;
    const k = 1.15 * vn;
    const vx2 = (vx + k * nx) * 0.97;
    const vz2 = (vz + k * nz) * 0.97;
    state.vForward = vx2 * fx + vz2 * fz;
    state.vLateral = vx2 * lx + vz2 * lz;
    state.yawRate *= 0.6;
    if (vn > 1.2) {
      hitCurb = true;
      const front = -(nx * fx + nz * fz);
      const left = -(nx * lx + nz * lz);
      const [a, b]: [number, number] =
        Math.abs(front) > Math.abs(left) ? (front > 0 ? [0, 1] : [2, 3]) : left > 0 ? [0, 2] : [1, 3];
      state.cornerVel[a] += 1.6;
      state.cornerVel[b] += 1.4;
    }
    return vn;
  };
  const wl: ReadonlyArray<readonly [number, number]> = wheelLocal ?? [
    [trackWidth * 0.5, wheelBase * 0.5],
    [-trackWidth * 0.5, wheelBase * 0.5],
    [trackWidth * 0.5, -wheelBase * 0.5],
    [-trackWidth * 0.5, -wheelBase * 0.5]
  ];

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
    // Gare routière (au-delà de l'arrêt terminus) : manœuvre libre, demi-tour au rond-point.
    // Juste avant, le cap reste libre tant que le taxibe n'est pas redressé.
    const zone = terminusZoneAt(termini, state.z);
    const freeZone =
      zone ?? (Math.abs(state.headingRel) > HEADING_LIMIT ? terminusZoneAt(termini, state.z, 40) : null);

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
    if (absLane > 5.45 && !zone) {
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
      // Manœuvre à basse vitesse : le taxibe suit sa géométrie de braquage (Ackermann),
      // comme un vrai Sprinter (~7 m de rayon) — le modèle de pneus seul l'élargissait à ~15 m
      // vers 15 km/h, trop pour les ronds-points des gares. Sans effet au-delà de ~29 km/h.
      const kinBlend = 1 - THREE.MathUtils.smoothstep(absV, 3, 8);
      if (kinBlend > 0) {
        const kinYawRate = (state.vForward * Math.tan(state.steerAngle)) / wheelBase;
        state.yawRate += (kinYawRate - state.yawRate) * Math.min(1, kinBlend * 14 * subDt);
      }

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
    if (freeZone) {
      state.headingRel = wrapPi(state.headingRel);
    } else {
      state.headingRel = THREE.MathUtils.clamp(state.headingRel, -HEADING_LIMIT, HEADING_LIMIT);
    }

    const maxLane = 6.2;
    if (zone) {
      // Voie d'accès, aire de la gare ou anneau du rond-point : bordures tout autour
      const x0 = road.getRoadX(state.z) + state.laneOffset;
      const z0 = state.z;
      const c = clampToTerminus(zone, x0, z0);
      if (c.push > 0) {
        state.z = c.z;
        state.laneOffset = c.x - road.getRoadX(c.z);
        wallBounce((c.x - x0) / c.push, (c.z - z0) / c.push);
      }
    } else if (Math.abs(state.laneOffset) > maxLane) {
      const sideSign = Math.sign(state.laneOffset);
      state.laneOffset = sideSign * maxLane;
      if (freeZone) {
        // Taxibe encore en travers (sortie de gare) : simple appui sur la bordure
        wallBounce(-sideSign, 0);
      } else {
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
    }

    // Demi-tour réel : le taxibe pointe vers l'autre sens de la ligne
    if (freeZone && Math.abs(state.headingRel) > FLIP_HEADING) {
      state.routeDir = state.routeDir === 1 ? -1 : 1;
      state.headingRel = wrapPi(state.headingRel - Math.PI);
      flipped = freeZone;
    }

    state.wheelSpin += (state.vForward / wheelRadius) * subDt;

    const fuelBurn = (0.0012 + (effectiveThrottle ? (state.rpm / 3500) * 0.0045 : 0)) * subDt;
    state.fuelPercent = Math.max(0, state.fuelPercent - fuelBurn * 100 * 0.08);

    // 8. Roues (masses non suspendues), nids-de-poule réels et suspensions indépendantes.
    //    Position monde de chaque roue = même transformation que le modèle affiché.
    const roadYawNow = state.routeDir === 1 ? Math.atan2(slopeX, 1) : Math.atan2(-slopeX, -1);
    const yawNow = roadYawNow + state.headingRel;
    const cosY = Math.cos(yawNow);
    const sinY = Math.sin(yawNow);
    const rootX = road.getRoadX(state.z) + state.laneOffset;
    const rootZ = state.z;
    const fSign = state.vForward >= 0 ? 1 : -1;
    // Amortisseurs fatigués : la caisse rebondit davantage
    const damper = damperC * (0.5 + 0.5 * (state.suspensionHealth / 100));
    const impactsBefore = impacts.length;

    const roughnessAmp =
      state.surfaceType === 'laterite' ? 0.032 : state.surfaceType === 'cobble' ? 0.011 : 0.002;
    for (let w = 0; w < 4; w++) {
      const lx = wl[w][0];
      const lz = wl[w][1];
      const wx = rootX + lx * cosY + lz * sinY;
      const wz = rootZ - lx * sinY + lz * cosY;
      const push = state.wheels.step(
        w,
        holes,
        wx,
        wz,
        sinY * fSign,
        cosY * fSign,
        wheelRadius,
        state.cornerDisp[w],
        subDt,
        impacts
      );
      if (push > 0) {
        // Le bord du trou relance la roue : sec dans la caisse, perte de vitesse,
        // coup de volant du côté touché (roues avant).
        state.cornerVel[w] += push * IMPACT_TRANSFER;
        const isFront = w < 2;
        const loss = Math.min(Math.abs(state.vForward), push * (isFront ? 0.035 : 0.025));
        state.vForward -= Math.sign(state.vForward) * loss;
        if (isFront && Math.abs(state.vForward) > 1) {
          const side = w === 0 ? 1 : -1;
          state.yawRate += side * push * 0.03;
          state.steerAngle += side * push * 0.008;
        }
      }

      const phase = state.z * 2.1 + w * 1.7;
      const roadBump =
        Math.sin(phase) * Math.cos(phase * 0.43) * roughnessAmp * Math.min(1, absV / 4);
      const wy = state.wheels.y[w];
      const wvy = state.wheels.vy[w];
      // Amortisseur dégressif : ferme pour tenir la caisse, il s'ouvre sur les chocs secs
      const rel = state.cornerVel[w] - wvy;
      const absRel = Math.abs(rel);
      const dampRel =
        absRel < DAMPER_KNEE ? rel : Math.sign(rel) * (DAMPER_KNEE + (absRel - DAMPER_KNEE) * DAMPER_HIGH_SLOPE);
      const springForce = -springK * (state.cornerDisp[w] - (wy + roadBump)) - damper * dampRel;
      state.cornerVel[w] += springForce * subDt;
      state.cornerDisp[w] += state.cornerVel[w] * subDt;
      // Butée : la roue ne remonte pas à plus de 12 cm vers la caisse. Quand elle cogne,
      // la caisse (lourde) n'encaisse que sa part du choc.
      const bump = wy - state.cornerDisp[w] - 0.12;
      if (bump > 0) {
        state.cornerDisp[w] += BUMP_SHARE * bump;
        state.wheels.y[w] = wy - (1 - BUMP_SHARE) * bump;
        if (wvy > state.cornerVel[w]) {
          const vc = state.cornerVel[w] + BUMP_SHARE * (wvy - state.cornerVel[w]);
          state.cornerVel[w] = vc;
          state.wheels.vy[w] = vc;
        }
      }
      if (state.cornerDisp[w] > 0.24) {
        state.cornerDisp[w] = 0.24;
        if (state.cornerVel[w] > 0) state.cornerVel[w] = 0;
      } else if (state.cornerDisp[w] < -0.24) {
        state.cornerDisp[w] = -0.24;
        if (state.cornerVel[w] < 0) state.cornerVel[w] = 0;
      }
      // Roue affichée : le pneu s'écrase mais la jante ne traverse pas le sol
      state.wheelTravel[w] = Math.max(state.wheels.y[w], state.wheels.ground[w] - 0.015) + roadBump * 0.7;
    }

    // Dégâts : seuls les vrais chocs de bord abîment les amortisseurs (et un coup de
    // jante bien plus que le reste). Rouler au pas dans les trous ne casse rien.
    for (let i = impactsBefore; i < impacts.length; i++) {
      const im = impacts[i];
      if (im.kind !== 'edge') continue;
      hitLavakaSeverity = Math.max(hitLavakaSeverity, im.strength);
      if (im.strength > 2.3) {
        const dmg = Math.min(4.5, 0.42 * Math.pow(im.strength - 2.3, 1.4)) / vehicle.suspension;
        state.suspensionHealth = Math.max(0, state.suspensionHealth - dmg);
      }
    }

    const staticSag = -0.028 * (loadRatio - 1.0);
    const avgDisp =
      (state.cornerDisp[0] + state.cornerDisp[1] + state.cornerDisp[2] + state.cornerDisp[3]) * 0.25;
    const frontAvg = (state.cornerDisp[0] + state.cornerDisp[1]) * 0.5;
    const rearAvg = (state.cornerDisp[2] + state.cornerDisp[3]) * 0.5;
    const leftAvg = (state.cornerDisp[0] + state.cornerDisp[2]) * 0.5;
    const rightAvg = (state.cornerDisp[1] + state.cornerDisp[3]) * 0.5;

    // Angles géométriques (débattements / empattement, voie) + transferts de charge.
    // rotation.x > 0 = nez qui plonge ; rotation.z > 0 = côté gauche (+x local) qui monte.
    const targetPitch =
      Math.atan2(rearAvg - frontAvg, wheelBase) +
      THREE.MathUtils.clamp(-accelLong * 0.0045, -0.045, 0.045);
    const targetRoll =
      Math.atan2(leftAvg - rightAvg, trackWidth) +
      THREE.MathUtils.clamp(-state.lateralG * 0.14 * (0.85 + loadRatio * 0.25), -0.11, 0.11);

    state.chassisHeave = THREE.MathUtils.lerp(state.chassisHeave, staticSag + avgDisp, subDt * 18);
    state.chassisPitch = THREE.MathUtils.lerp(state.chassisPitch, targetPitch, subDt * 12);
    state.chassisRoll = THREE.MathUtils.lerp(state.chassisRoll, targetRoll, subDt * 12);
  }

  // Repère de la route à la position finale, dans le sens de marche final (le sens a pu
  // s'inverser pendant le pas : le cap affiché doit rester continu)
  {
    const dirEnd = state.routeDir;
    const sx = road.getRoadSlopeX(state.z);
    roadYaw = dirEnd === 1 ? Math.atan2(sx, 1) : Math.atan2(-sx, -1);
    const yB = road.getRoadY(state.z - 1.5 * dirEnd);
    const yF = road.getRoadY(state.z + 1.5 * dirEnd);
    roadPitch = -Math.atan2((yF - yB) / 3.0, 1);
  }

  return {
    hitLavakaSeverity,
    impacts,
    hitCurb,
    roadPitch,
    roadYaw,
    flipped
  };
}