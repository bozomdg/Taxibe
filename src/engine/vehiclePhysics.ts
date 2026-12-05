import * as THREE from 'three';
import { TaxibeLine, TaxibeVehicleSpec } from '../data/madagascarData';
import {
  createDrivetrainState,
  DrivetrainEvents,
  DrivetrainSpec,
  DrivetrainState,
  gearLabel,
  GearLabel,
  totalRatioFor,
  tryShift,
  stepDrivetrain
} from './drivetrain';

export type { GearLabel };
export type { DrivetrainState };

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
  /** Chaîne cinématique manuelle « My Summer Car » : moteur, embrayage, boîte, usure */
  drivetrain: DrivetrainState;
  /** Mémoire des touches de passage de rapport (détection de front) */
  shiftUpHeld: boolean;
  shiftDownHeld: boolean;
  /** Accélération longitudinale du dernier pas (m/s²) — transfert de charge */
  longAccel: number;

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
  /** Pédales analogiques (0..1) : si absents, on retombe sur les booléens */
  throttleAmount?: number;
  brakeAmount?: number;
  /** Conduite manuelle « My Summer Car » */
  clutch?: number;
  choke?: number;
  starter?: boolean;
  shiftUp?: boolean;
  shiftDown?: boolean;
  /** Aides de conduite : embrayage auto, passages auto, anti-calage */
  assist?: boolean;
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

/** Réglages de boîte/pont par véhicule (rapports réels, pont court de taxibe). */
const DRIVETRAIN_TUNING: Record<
  string,
  {
    idleRpm: number;
    stallRpm: number;
    redlineRpm: number;
    limiterRpm: number;
    peakTorqueNm: number;
    engineInertia: number;
    gearRatios: number[];
    reverseRatio: number;
    finalDrive: number;
    starterRpm: number;
    tankLiters: number;
  }
> = {
  'sprinter-312d': {
    idleRpm: 780,
    stallRpm: 330,
    redlineRpm: 3900,
    limiterRpm: 4150,
    peakTorqueNm: 220,
    engineInertia: 0.55,
    gearRatios: [4.63, 2.55, 1.55, 1.0, 0.78],
    reverseRatio: 4.0,
    finalDrive: 4.11,
    starterRpm: 220,
    tankLiters: 70
  },
  'mazda-bongo': {
    idleRpm: 820,
    stallRpm: 350,
    redlineRpm: 4200,
    limiterRpm: 4450,
    peakTorqueNm: 168,
    engineInertia: 0.45,
    gearRatios: [3.96, 2.26, 1.44, 1.0, 0.78],
    reverseRatio: 4.2,
    finalDrive: 4.3,
    starterRpm: 240,
    tankLiters: 60
  },
  'mercedes-307d': {
    idleRpm: 700,
    stallRpm: 300,
    redlineRpm: 3600,
    limiterRpm: 3850,
    peakTorqueNm: 190,
    engineInertia: 0.72,
    gearRatios: [4.15, 2.28, 1.44, 1.0, 0.8],
    reverseRatio: 4.5,
    finalDrive: 4.6,
    starterRpm: 200,
    tankLiters: 65
  }
};

const specCache = new Map<string, DrivetrainSpec>();

/** Masse à vide (kg) selon le véhicule choisi au garage. */
export function baseMassForVehicle(vehicle: TaxibeVehicleSpec): number {
  return vehicle.id === 'mazda-bongo' ? 1850 : vehicle.id === 'mercedes-307d' ? 2550 : 2350;
}

/** Construit (et met en cache) la chaîne cinématique du véhicule courant. */
export function getDrivetrainSpec(
  vehicle: TaxibeVehicleSpec,
  wheelRadius: number,
  massKg: number
): DrivetrainSpec {
  const tuning = DRIVETRAIN_TUNING[vehicle.id] ?? DRIVETRAIN_TUNING['sprinter-312d'];
  const cached = specCache.get(vehicle.id);
  if (cached) {
    cached.massKg = massKg;
    cached.wheelRadius = wheelRadius;
    return cached;
  }
  const spec: DrivetrainSpec = {
    ...tuning,
    // Le facteur « acceleration » de la fiche véhicule module le couple moteur,
    // l'équilibre des performances d'origine est donc conservé.
    peakTorqueNm: tuning.peakTorqueNm * vehicle.acceleration,
    clutchCapacityNm: tuning.peakTorqueNm * vehicle.acceleration * 1.45,
    drivelineEfficiency: 0.9,
    wheelRadius,
    massKg
  };
  specCache.set(vehicle.id, spec);
  return spec;
}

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
    rpm: 0,
    drivetrain: createDrivetrainState(),
    shiftUpHeld: false,
    shiftDownHeld: false,
    longAccel: 0,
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

function emptyDriveEvents(): DrivetrainEvents {
  return {
    started: false,
    stalled: false,
    grind: false,
    limiterCut: false,
    overRev: false,
    cranking: false,
    needsChoke: false,
    lurch: false,
    wheelSpin: false,
    noFuel: false,
    flatBattery: false,
    flooded: false
  };
}

export interface StepResult {
  hitLavakaSeverity: number;
  hitCurb: boolean;
  roadPitch: number;
  roadYaw: number;
  /** Événements moteur/boîte du dernier pas (calage, craquement, limiteur, surrégime…) */
  drive: DrivetrainEvents;
  /** Couple moteur instantané (N·m) */
  engineTorqueNm: number;
  /** Glissement d'embrayage 0..1 */
  clutchSlip: number;
  /** Patinage des roues motrices 0..1 */
  wheelSlip: number;
  /** Rapport effectivement enclenché */
  gearIndex: -1 | 0 | 1 | 2 | 3 | 4 | 5;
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

  // Cumul des événements de conduite (moteur calé, pignons qui craquent…)
  const driveEvents = emptyDriveEvents();
  const mergeDriveEvents = (src: DrivetrainEvents) => {
    driveEvents.started = driveEvents.started || src.started;
    driveEvents.stalled = driveEvents.stalled || src.stalled;
    driveEvents.grind = driveEvents.grind || src.grind;
    driveEvents.limiterCut = driveEvents.limiterCut || src.limiterCut;
    driveEvents.overRev = driveEvents.overRev || src.overRev;
    driveEvents.cranking = driveEvents.cranking || src.cranking;
    driveEvents.needsChoke = driveEvents.needsChoke || src.needsChoke;
    driveEvents.lurch = driveEvents.lurch || src.lurch;
    driveEvents.wheelSpin = driveEvents.wheelSpin || src.wheelSpin;
    driveEvents.noFuel = driveEvents.noFuel || src.noFuel;
    driveEvents.flatBattery = driveEvents.flatBattery || src.flatBattery;
    driveEvents.flooded = driveEvents.flooded || src.flooded;
  };
  let fDrive = 0;
  let engineTorqueNm = 0;
  let clutchSlipOut = 0;
  let wheelSlipOut = 0;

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
      state.surfaceType === 'asphalt' ? 0.85 : state.surfaceType === 'cobble' ? 0.75 : 0.58;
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

    // 4. Chaîne cinématique manuelle « My Summer Car » ---------------------
    // Contact, démarreur, starter (choke), embrayage, boîte manuelle, calage,
    // frein moteur, limiteur et usures : tout est simulé dans drivetrain.ts.
    const assist = Boolean(inputs.assist);    const spec = getDrivetrainSpec(vehicle, wheelRadius, totalMass);
    const drive = state.drivetrain;

    const throttleAmount = THREE.MathUtils.clamp(
      inputs.throttleAmount ?? state.delayedThrottle,
      0,
      1
    );
    const brakeAmount = THREE.MathUtils.clamp(
      inputs.brakeAmount ?? state.delayedBrake,
      0,
      1
    );
    const wheelOmega = state.vForward / wheelRadius;

    let clutchPedal = THREE.MathUtils.clamp(inputs.clutch ?? (assist ? 1 : 0), 0, 1);
    let chokeAmount = THREE.MathUtils.clamp(inputs.choke ?? 0, 0, 1);
    let starterKey = Boolean(inputs.starter);

    // La pédale et le starter sont mémorisés dans l'état AVANT le calcul de la
    // boîte : le passage de rapport doit voir l'embrayage réellement enfoncé.
    const prevClutchPedal = drive.clutchPedal;
    drive.clutchPedal = clutchPedal;
    drive.choke = chokeAmount;

    if (assist) {
      // Embrayage automatique progressif : on patine au départ puis on embraye,
      // ce qui évite à la fois le calage et le blocage « débrayé à l'arrêt »
      // (où la voiture ne pouvait jamais s'élancer).
      let targetClutch = 1; // 1 = débrayé, 0 = embrayé
      if (drive.gearIndex !== 0 && drive.engineState === 'running') {
        if (Math.abs(state.vForward) > 1.0) {
          targetClutch = 0; // lancé : embrayage complet
        } else if (throttleAmount > 0.06) {
          // Départ : l'électronique fait patiner d'autant moins que le moteur
          // a pris des tours (auto-embrayage), ce qui évite le calage.
          const engagement = THREE.MathUtils.clamp(
            (drive.rpm - spec.idleRpm * 1.05) / 900,
            0,
            1
          );
          targetClutch = 0.74 - 0.52 * Math.sqrt(engagement);
        }
      }
      const rate = targetClutch < prevClutchPedal ? 3.4 : 7.0;
      clutchPedal = THREE.MathUtils.clamp(
        prevClutchPedal + (targetClutch - prevClutchPedal) * Math.min(1, subDt * rate),
        0,
        1
      );
      // Anti-calage : si le régime s'effondre quand même, on débraye partiellement.
      if (
        drive.engineState === 'running' &&
        drive.gearIndex !== 0 &&
        drive.rpm < spec.idleRpm * 0.85
      ) {
        clutchPedal = Math.max(clutchPedal, 0.5);
      }
      drive.clutchPedal = clutchPedal;
      // Démarrage automatique (démarreur + starter pilotés par l'électronique).
      if (
        drive.engineState !== 'running' &&
        (throttleAmount > 0.08 || drive.engineState === 'stalled')
      ) {
        starterKey = true;
        clutchPedal = Math.max(clutchPedal, 0.95);
        chokeAmount = drive.coolantTemp < 55 ? 1 : 0;
      }
      // Passages automatiques, comme l'ancienne boîte 5 rapports.
      if (drive.gearIndex === 0 && throttleAmount > 0.08 && state.vForward >= -0.2) {
        // Départ : la première s'enclenche toute seule.
        drive.gearIndex = 1;
      }
      if (drive.gearIndex > 0) {
        const rpmAtGear =
          (wheelOmega * Math.abs(totalRatioFor(spec, drive.gearIndex)) * 30) / Math.PI;
        const wantsUp = rpmAtGear > 3300 && drive.gearIndex < 5;
        const wantsDown = rpmAtGear < 1350 && drive.gearIndex > 1;
        if (wantsUp || wantsDown) {
          // Comme une boîte pilotée : on débraye le temps du passage, sinon les
          // pignons craquent et le rapport n'est jamais enclenché.
          drive.clutchPedal = 1;
          clutchPedal = 1;
          tryShift(drive, spec, wantsUp ? 1 : -1, wheelOmega);
        }
      }
      // Marche arrière : frein maintenu à l'arrêt, exactement comme avant.
      if (brakeAmount > 0.45 && state.vForward <= 0.45 && drive.gearIndex !== -1) {
        drive.gearIndex = -1;
      } else if (
        drive.gearIndex === -1 &&
        (state.vForward > 0.6 || throttleAmount > 0.25)
      ) {
        drive.gearIndex = 1;
      }
    } else {
      // Boîte manuelle : un appui sur la commande = un rapport (front montant).
      if (Boolean(inputs.shiftUp) && !state.shiftUpHeld) {
        if (tryShift(drive, spec, 1, wheelOmega).grind) driveEvents.grind = true;
      }
      if (Boolean(inputs.shiftDown) && !state.shiftDownHeld) {
        if (tryShift(drive, spec, -1, wheelOmega).grind) driveEvents.grind = true;
      }
    }
    state.shiftUpHeld = Boolean(inputs.shiftUp);
    state.shiftDownHeld = Boolean(inputs.shiftDown);

    // Adhérence du train arrière (propulsion) : transfert de charge + revêtement.
    const rearWeightN =
      totalMass *
      9.81 *
      (0.46 + THREE.MathUtils.clamp(-state.longAccel * 0.03, -0.14, 0.16));
    const maxTractionForce =
      rearWeightN * surfaceGrip * (inputs.handbrake ? 0.35 : 1);

    const driveStep = stepDrivetrain(
      drive,
      spec,
      { throttle: throttleAmount, clutch: clutchPedal, choke: chokeAmount, key: starterKey },
      wheelOmega,
      maxTractionForce,
      state.fuelPercent > 0.02,
      THREE.MathUtils.clamp(loadRatio - 0.85, 0, 1),
      subDt
    );
    mergeDriveEvents(driveStep.events);
    fDrive = driveStep.driveForceN;    engineTorqueNm = driveStep.rpm === 0 ? 0 : drive.torqueNm;
    clutchSlipOut = driveStep.clutchSlip;
    wheelSlipOut = driveStep.wheelSlip;
    state.rpm = driveStep.rpm;
    state.gearIndex = drive.gearIndex;
    state.gear = gearLabel(drive.gearIndex);
    state.isReversing = drive.gearIndex === -1;

    // 5. Forces longitudinales
    let fBrake = 0;
    if (!state.isReversing && brakeAmount > 0.03 && state.vForward > 0.05) {
      fBrake = -34000 * surfaceGrip * brakeAmount;
    } else if (inputs.handbrake) {
      fBrake = -Math.sign(state.vForward || 1) * 26000 * surfaceGrip;
    } else if (
      assist &&
      state.isReversing &&
      brakeAmount > 0.03 &&
      state.vForward < -0.05
    ) {
      fBrake = 34000 * surfaceGrip * brakeAmount;
    }

    const fGravity = -totalMass * 9.81 * Math.sin(Math.atan(slopeDy)) * Math.cos(state.headingRel);
    const fAero = -0.5 * 1.225 * 4.6 * 0.68 * state.vForward * Math.abs(state.vForward);
    const fRolling =
      -totalMass *
      9.81 *
      rollingDragCoeff *
      Math.sign(state.vForward) *
      (Math.abs(state.vForward) > 0.05 ? 1 : 0);

    // Le frein moteur vient de la chaîne cinématique (couple négatif de l'embrayage).
    const accelLong = (fDrive + fBrake + fGravity + fAero + fRolling) / totalMass;
    const prevV = state.vForward;
    state.vForward += accelLong * subDt;
    state.longAccel = accelLong;

    if (
      throttleAmount < 0.06 &&
      Math.abs(state.vForward) < 0.08 &&
      Math.abs(slopeDy) < 0.03 &&
      clutchPedal > 0.4
    ) {
      state.vForward = 0;
    }
    if (prevV > 0 && state.vForward < 0 && drive.gearIndex !== -1) {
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

      state.isDrifting =
        (inputs.handbrake && Math.abs(state.vLateral) > 1.2 && absV > 6) ||
        wheelSlipOut > 0.35;
    } else {
      state.vLateral *= Math.exp(-16 * subDt);
      state.yawRate *= Math.exp(-16 * subDt);
      state.lateralG = THREE.MathUtils.lerp(state.lateralG, 0, subDt * 10);
      state.isDrifting = wheelSlipOut > 0.5 && absV > 1.5;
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

    // Limite hors chaussée : trottoir praticable (le bord dur reste ~6.2, on autorise jusqu'au trottoir)
    const maxLane = 9.6;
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

    // Consommation réelle du moteur (ralenti, charge, calé = 0)
    state.fuelPercent = Math.max(0, state.fuelPercent - driveStep.fuelPercentPerSecond * subDt);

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
          // Choc ressenti : impulsion nettement renforcée, la caisse encaisse
          // le creux (compression) puis rebondit.
          const impulse = THREE.MathUtils.clamp(impactSpeed / 15, 1.0, 5.4);
          state.cornerVel[w] += impulse;
          state.cornerVel[w ^ 1] += impulse * 0.35;
          state.cornerVel[(w + 2) % 4] += impulse * 0.22;
          state.cornerDisp[w] = Math.max(-0.2, state.cornerDisp[w] - 0.05);
          hitLavakaSeverity = Math.max(hitLavakaSeverity, Math.max(0.65, impulse * 0.6));

          if (impactSpeed > 26) {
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
    roadYaw,
    drive: driveEvents,
    engineTorqueNm,
    clutchSlip: clutchSlipOut,
    wheelSlip: wheelSlipOut,
    gearIndex: state.gearIndex as -1 | 0 | 1 | 2 | 3 | 4 | 5
  };
}