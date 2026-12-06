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
  /** Accélération longitudinale de la caisse du dernier pas (m/s², sans la gravité) */
  longAccel: number;
  /** 4-corner suspension state: [FL, FR, RL, RR] */
  cornerDisp: [number, number, number, number];
  cornerVel: [number, number, number, number];
  wheelTravel: [number, number, number, number];
  /** Hauteur de route (≤ 0) sous chaque roue due aux lavakas, pas précédent */
  wheelRoadH?: [number, number, number, number];
  /** Dernier choc de lavaka par roue (ms) */
  wheelHitMs?: [number, number, number, number];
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
  /** Maintien du frein à l'arrêt avant passage auto en marche arrière */
  assistReverseHold: number;
  /** Vrai si le freinage en cours a commencé pendant un trajet en marche avant */
  assistBrakedFromMove: boolean;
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
  /** Météo : 0..1 humidité de la chaussée et flaques (aquaplanage) */
  wetness?: number;
  standingWater?: number;
}

export interface PotholeCollider {
  zPos: number;
  xPos: number;
  radius: number;
  lastHitTime: number;
  /** Profondeur réelle du creux (m). Si absente, même formule que potholeSpecs. */
  depth?: number;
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
    wheelRoadH: [0, 0, 0, 0],
    wheelHitMs: [-1e9, -1e9, -1e9, -1e9],
    delayedSteerInput: 0,
    delayedThrottle: 0,
    delayedBrake: 0,
    assistReverseHold: 0,
    assistBrakedFromMove: false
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

/** Réglages du comportement dans les lavakas */
const LAVAKA_PHYS = {
  reachMul: 1.35,       // rayon physique du trou = radius × 1.35
  wallFrac: 0.45,       // part du rayon occupée par la paroi (petit = bord plus raide)
  bodyFollow: 0.6,      // part du creux que la caisse suit (le reste = roue qui pend)
  edgeGainUp: 1.0,      // dureté du choc en sortie de trou
  edgeGainDown: 0.4,    // dureté de la chute en entrée
  bumpStop: 0.22,       // course max de suspension (m)
  severityGain: 0.8,    // sévérité envoyée à la caméra / au son
  severityMax: 1.8,     // plafond (baisse-le si ça tremble trop)
  strikeMinRate: 0.9,   // vitesse de remontée (m/s) pour compter un choc
  rehitMs: 450,         // délai mini entre deux chocs sur la même roue
  pitchGain: 0.3,       // inclinaison avant/arrière (avant : 0.18)
  rollGain: 0.4         // inclinaison gauche/droite (avant : 0.22)
};

/** Réglages de conduite (freinage, direction, basse vitesse, maintien en côte) */
const DRIVING = {
  brakeCapacityN: 26000,     // force max des freins de service (N) avant limite d'adhérence
  handbrakeCapacityN: 15000, // frein à main : essieu arrière seulement
  gripSteerFactor: 1.25,     // >1 = on tolère un peu de sous-virage ; 1 = braquage limité à l'adhérence
  minSteerAngle: 0.08,       // braquage mini conservé à haute vitesse (rad)
  kinematicLowMs: 1.5,       // sous cette vitesse : modèle cinématique pur
  kinematicHighMs: 5.0,      // au-dessus : modèle de pneus pur
  kinematicRate: 14,         // vitesse de convergence du modèle cinématique
  loadTransferPerMs2: 0.027, // part du poids transférée par m/s² (≈ hauteur CdG / empattement / g)
  holdSpeedMs: 0.12          // sous cette vitesse, frein serré = véhicule immobilisé
};

/** Profondeur (m) du creux au point (x, z) : fond plat + paroi raide. */
function lavakaDepthAt(ph: PotholeCollider, x: number, z: number): number {
  const depth = ph.depth ?? 0.14 + Math.abs(Math.sin(ph.zPos * 0.37)) * 0.1;
  const R = ph.radius * LAVAKA_PHYS.reachMul;
  const u = 1 - Math.hypot(x - ph.xPos, z - ph.zPos) / R;
  if (u <= 0) return 0;
  const s = Math.min(1, u / LAVAKA_PHYS.wallFrac);
  return depth * s * s * (3 - 2 * s); // smoothstep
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
  const D = DRIVING;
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
    const wetness = THREE.MathUtils.clamp(inputs.wetness ?? 0, 0, 1);
    const standingWater = THREE.MathUtils.clamp(inputs.standingWater ?? 0, 0, 1);
    const absSpeedNow = Math.abs(state.vForward);
    const hydroFactor =
      standingWater > 0.1 && absSpeedNow > 11
        ? THREE.MathUtils.clamp((absSpeedNow - 11) / 14, 0, 1) * standingWater
        : 0;
    const baseGrip =
      state.surfaceType === 'asphalt' ? 0.85 : state.surfaceType === 'cobble' ? 0.75 : 0.58;
    const wetLoss =
      state.surfaceType === 'asphalt' ? 0.24 : state.surfaceType === 'cobble' ? 0.34 : 0.38;
    const surfaceGrip = Math.max(
      0.24,
      baseGrip * (1 - wetLoss * wetness) * (1 - 0.35 * hydroFactor)
    );
    const baseRolling =
      state.surfaceType === 'asphalt' ? 0.015 : state.surfaceType === 'cobble' ? 0.024 : 0.068;
    const rollingDragCoeff =
      baseRolling +
      (state.surfaceType === 'laterite' ? 0.042 * wetness : 0.008 * standingWater) +
      0.035 * hydroFactor;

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
    // Braquage max : réduit avec la vitesse ET limité par l'adhérence disponible
    // (un volant au clavier est tout ou rien : sans cette limite, tête-à-queue).
    const speedNow = Math.abs(state.vForward);
    const gripSteerLimit = Math.atan(
      (surfaceGrip * 9.81 * D.gripSteerFactor * wheelBase) / Math.max(speedNow * speedNow, 1)
    );
    const maxSteerAngle = Math.min(
      THREE.MathUtils.lerp(0.42, 0.13, Math.pow(speedFactor, 0.75)) *
      (0.92 + vehicle.handling * 0.1),
      Math.max(D.minSteerAngle, gripSteerLimit)
    );
    const targetSteer = steerInput * maxSteerAngle;
    const steerRate = steerInput !== 0 ? 4.8 : 8.5;
    state.steerAngle = THREE.MathUtils.lerp(state.steerAngle, targetSteer, subDt * steerRate);

    // 4. Chaîne cinématique manuelle « My Summer Car » ---------------------
    // Contact, démarreur, starter (choke), embrayage, boîte manuelle, calage,
    // frein moteur, limiteur et usures : tout est simulé dans drivetrain.ts.
    const assist = Boolean(inputs.assist);
    const spec = getDrivetrainSpec(vehicle, wheelRadius, totalMass);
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

    if (!assist || brakeAmount <= 0.08) {
      state.assistReverseHold = 0;
      state.assistBrakedFromMove = false;
    } else if (state.vForward > 0.45) {
      state.assistReverseHold = 0;
      state.assistBrakedFromMove = true;
    } else if (Math.abs(state.vForward) <= 0.45) {
      state.assistReverseHold += subDt;
    }

    const wantForwardInAssist = assist && throttleAmount > 0.06 && brakeAmount <= 0.05;
    const assistForwardBrake = wantForwardInAssist && state.vForward < -0.55;
    const reverseHoldThreshold = state.assistBrakedFromMove ? 0.52 : 0.08;
    const readyForAutoReverse =
      assist &&
      !wantForwardInAssist &&
      brakeAmount > 0.15 &&
      state.vForward <= 0.45 &&
      (drive.gearIndex === -1 || state.assistReverseHold >= reverseHoldThreshold);

    // En automatique, S sert de frein en marche avant puis de commande de
    // recul après un court maintien à l'arrêt (ou si déjà en marche arrière).
    const autoReverseDemand =
      assist &&
      !wantForwardInAssist &&
      brakeAmount > 0.03 &&
      ((drive.gearIndex === -1 && state.vForward <= 0.45) || readyForAutoReverse);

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
      if (assistForwardBrake) {
        targetClutch = 1;
      } else if (drive.gearIndex !== 0 && drive.engineState === 'running') {
        if (Math.abs(state.vForward) > 1.0) {
          targetClutch = 0; // lancé : embrayage complet
        } else if (throttleAmount > 0.06 || autoReverseDemand) {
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
        (throttleAmount > 0.08 ||
          (autoReverseDemand && brakeAmount > 0.08) ||
          drive.engineState === 'stalled')
      ) {
        starterKey = true;
        clutchPedal = Math.max(clutchPedal, 0.95);
        chokeAmount = drive.coolantTemp < 55 ? 1 : 0;
      }

      // En automatique, Z (accélérateur) doit toujours sortir de la marche arrière.
      if (wantForwardInAssist) {
        if (drive.gearIndex === -1) {
          drive.clutchPedal = 1;
          clutchPedal = 1;
          if (state.vForward >= -0.55) {
            drive.gearIndex = 1;
          }
        } else if (drive.gearIndex === 0 && state.vForward >= -0.55) {
          drive.clutchPedal = 1;
          clutchPedal = 1;
          drive.gearIndex = 1;
        }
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

      // Marche arrière : touche R à l'arrêt, ou maintien de S après arrêt complet.
      const reversePressed = Boolean(inputs.shiftDown) && !state.shiftDownHeld;
      if (
        reversePressed &&
        Math.abs(state.vForward) <= 0.6 &&
        drive.gearIndex !== -1
      ) {
        drive.clutchPedal = 1;
        clutchPedal = 1;
        drive.gearIndex = -1;
      } else if (
        readyForAutoReverse &&
        Math.abs(state.vForward) <= 0.45 &&
        drive.gearIndex !== -1
      ) {
        drive.clutchPedal = 1;
        clutchPedal = 1;
        drive.gearIndex = -1;
      } else if (
        drive.gearIndex === -1 &&
        state.vForward > 0.6
      ) {
        drive.gearIndex = 1;
      }
    } else {
      // Boîte manuelle : un appui sur la commande = un rapport (front montant).
      if (Boolean(inputs.shiftUp) && !state.shiftUpHeld) {
        if (tryShift(drive, spec, 1, wheelOmega).grind) driveEvents.grind = true;
      }
      if (Boolean(inputs.shiftDown) && !state.shiftDownHeld) {
        // Select reverse directly when stopped from neutral or first gear.
        // Disengaging the clutch for this frame prevents a false gear grind.
        const stoppedForReverse = Math.abs(state.vForward) <= 0.45;
        if (stoppedForReverse && (drive.gearIndex === 0 || drive.gearIndex === 1)) {
          drive.clutchPedal = 1;
          clutchPedal = 1;
          drive.gearIndex = -1;
        } else if (tryShift(drive, spec, -1, wheelOmega).grind) {
          driveEvents.grind = true;
        }
      }
    }
    state.shiftUpHeld = Boolean(inputs.shiftUp);
    state.shiftDownHeld = Boolean(inputs.shiftDown);

    const drivetrainThrottle =
      assist &&
      drive.gearIndex === -1 &&
      brakeAmount > 0.03 &&
      state.vForward <= 0.45 &&
      !wantForwardInAssist
        ? Math.max(throttleAmount, brakeAmount)
        : assistForwardBrake
          ? 0
          : throttleAmount;

    // Adhérence du train arrière (propulsion) : transfert de charge + revêtement.
    // Accélérer charge l'arrière (+), freiner le décharge (−).
    const rearWeightN =
      totalMass *
      9.81 *
      (0.46 +
        THREE.MathUtils.clamp(state.longAccel * D.loadTransferPerMs2, -0.14, 0.16));
    const maxTractionForce =
      rearWeightN * surfaceGrip * (inputs.handbrake ? 0.35 : 1);

    const driveStep = stepDrivetrain(
      drive,
      spec,
      { throttle: drivetrainThrottle, clutch: clutchPedal, choke: chokeAmount, key: starterKey },
      wheelOmega,
      maxTractionForce,
      state.fuelPercent > 0.02,
      THREE.MathUtils.clamp(loadRatio - 0.85, 0, 1),
      subDt
    );
    mergeDriveEvents(driveStep.events);
    fDrive = driveStep.driveForceN;
    engineTorqueNm = driveStep.rpm === 0 ? 0 : drive.torqueNm;
    clutchSlipOut = driveStep.clutchSlip;
    wheelSlipOut = driveStep.wheelSlip;
    state.rpm = driveStep.rpm;
    state.gearIndex = drive.gearIndex;
    state.gear = gearLabel(drive.gearIndex);
    state.isReversing = drive.gearIndex === -1;

    // 5. Forces longitudinales
    // Freinage : plafonné par la capacité des freins ET par l'adhérence (m·g·μ).
    // En assisté, marche arrière enclenchée = S est la commande de recul, pas un frein.
    const gripLimitN = totalMass * 9.81 * surfaceGrip * 0.97;
    const assistReverseDrive =
      assist &&
      state.isReversing &&
      brakeAmount > 0.03 &&
      state.vForward <= 0.45 &&
      !wantForwardInAssist;
    let brakeCapN = 0;
    if ((brakeAmount > 0.03 && !assistReverseDrive) || assistForwardBrake) {
      const cmd = assistForwardBrake ? throttleAmount : brakeAmount;
      brakeCapN = Math.min(D.brakeCapacityN * cmd, gripLimitN);
    }
    if (inputs.handbrake) {
      // Le frein à main n'agit que sur l'essieu arrière
      brakeCapN = Math.max(
        brakeCapN,
        Math.min(D.handbrakeCapacityN, rearWeightN * surfaceGrip)
      );
    }
    // Le frein s'oppose toujours au mouvement (avant OU arrière) et n'agit qu'en roulant.
    const fBrake =
      Math.abs(state.vForward) > 0.05 ? -Math.sign(state.vForward) * brakeCapN : 0;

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
    // Accélération ressentie par la caisse : sans la gravité (déjà dans roadPitch).
    const accelBody = (fDrive + fBrake + fAero + fRolling) / totalMass;
    const prevV = state.vForward;
    state.vForward += accelLong * subDt;
    state.longAccel = accelBody;

    // Un frein ou une résistance ne peut pas inverser le sens de marche.
    if (
      prevV * state.vForward < 0 &&
      (fBrake !== 0 || (prevV > 0 && drive.gearIndex !== -1))
    ) {
      state.vForward = 0;
    }

    // Maintien à l'arrêt : frein (ou frein à main) serré, le véhicule ne roule pas
    // tant que la pente et le moteur ne dépassent pas la capacité du frein.
    if (
      brakeCapN > 0 &&
      Math.abs(state.vForward) < D.holdSpeedMs &&
      Math.abs(fDrive + fGravity) < brakeCapN
    ) {
      state.vForward = 0;
    }

    if (
      throttleAmount < 0.06 &&
      Math.abs(state.vForward) < 0.08 &&
      Math.abs(slopeDy) < 0.03 &&
      clutchPedal > 0.4
    ) {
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

      state.isDrifting =
        (inputs.handbrake && Math.abs(state.vLateral) > 1.2 && absV > 6) ||
        wheelSlipOut > 0.35;
    } else {
      state.vLateral *= Math.exp(-16 * subDt);
      if (inputs.handbrake) state.yawRate *= Math.exp(-16 * subDt);
      state.isDrifting = wheelSlipOut > 0.5 && absV > 1.5;
    }

    // Basse vitesse : le modèle de pneus (angles de dérive) devient instable.
    // On fond progressivement vers un modèle cinématique : yaw = v·tan(braquage)/L.
    // Marche arrière correcte : v < 0 inverse le sens de rotation.
    const kinBlend = THREE.MathUtils.clamp(
      (D.kinematicHighMs - absV) / (D.kinematicHighMs - D.kinematicLowMs),
      0,
      1
    );
    if (kinBlend > 0 && !inputs.handbrake) {
      const yawLimit = (surfaceGrip * 9.81 * 1.1) / Math.max(absV, 1);
      const kinYaw = THREE.MathUtils.clamp(
        (state.vForward * Math.tan(state.steerAngle)) / wheelBase,
        -yawLimit,
        yawLimit
      );
      const k = kinBlend * Math.min(1, subDt * D.kinematicRate);
      state.yawRate += (kinYaw - state.yawRate) * k;
      state.vLateral *= Math.exp(-kinBlend * D.kinematicRate * subDt);
    }

    // G latéral réel (mouvement effectif, donc borné par l'adhérence) :
    // sur la latérite le roulis reste faible, sur l'asphalte il est franc.
    const targetLatG = THREE.MathUtils.clamp((state.vForward * state.yawRate) / 9.81, -1.1, 1.1);
    state.lateralG = THREE.MathUtils.lerp(
      state.lateralG,
      targetLatG,
      Math.min(1, subDt * 10)
    );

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
    const L = LAVAKA_PHYS;
    const halfT = trackWidth * 0.5;
    const wheelOffsets: [number, number][] = [
      [state.laneOffset + halfT * dir, state.z + halfWB * dir],
      [state.laneOffset - halfT * dir, state.z + halfWB * dir],
      [state.laneOffset + halfT * dir, state.z - halfWB * dir],
      [state.laneOffset - halfT * dir, state.z - halfWB * dir]
    ];

    const wheelHitMs = state.wheelHitMs ?? (state.wheelHitMs = [-1e9, -1e9, -1e9, -1e9]);
    const prevRoadH = state.wheelRoadH ?? (state.wheelRoadH = [0, 0, 0, 0]);

    // Hauteur de route sous chaque roue : enveloppe du pneu (3 points sur la
    // surface de contact) -> la roue "enjambe" un peu le bord au lieu de le suivre.
    const patch = wheelRadius * 0.55;
    const potH: [number, number, number, number] = [0, 0, 0, 0];
    const wheelPh: (PotholeCollider | null)[] = [null, null, null, null];
    for (const ph of potholes) {
      if (Math.abs(state.z - ph.zPos) > ph.radius * L.reachMul + halfWB + patch + 1) continue;
      for (let w = 0; w < 4; w++) {
        const [wx, wz] = wheelOffsets[w];
        const shallow = Math.min(
          lavakaDepthAt(ph, wx, wz - patch),
          lavakaDepthAt(ph, wx, wz),
          lavakaDepthAt(ph, wx, wz + patch)
        );
        if (shallow > 0) {
          potH[w] -= shallow;
          wheelPh[w] = ph;
        }
      }
    }

    // Vitesse verticale du sol sous chaque roue (m/s)
    const invDt = subDt > 1e-5 ? 1 / subDt : 0;
    const potHdot: [number, number, number, number] = [0, 0, 0, 0];
    for (let w = 0; w < 4; w++) {
      potHdot[w] = THREE.MathUtils.clamp((potH[w] - prevRoadH[w]) * invDt, -8, 8);
    }

    // Choc quand la roue remonte la paroi du trou
    for (let w = 0; w < 4; w++) {
      if (
        potHdot[w] > L.strikeMinRate &&
        prevRoadH[w] < -0.04 &&
        absV > 0.8 &&
        nowMs - wheelHitMs[w] > L.rehitMs
      ) {
        wheelHitMs[w] = nowMs;
        const ph = wheelPh[w];
        if (ph) ph.lastHitTime = nowMs;

        const speedK = THREE.MathUtils.clamp(absV / 10, 0.25, 1.15);
        const strike = -prevRoadH[w] * damperC * L.edgeGainUp * speedK;

        hitLavakaSeverity = Math.max(
          hitLavakaSeverity,
          THREE.MathUtils.clamp(strike * L.severityGain, 0.25, L.severityMax)
        );

        // Le trou freine le véhicule
        const loss = Math.min(Math.abs(state.vForward) * 0.5, strike * 0.12, 0.6);
        state.vForward -= Math.sign(state.vForward) * loss;

        // Une seule roue touchée : le véhicule est tiré vers le trou
        // (indices 0 et 2 = côté gauche, yawRate > 0 = vers la gauche)
        state.yawRate += (w % 2 === 0 ? 1 : -1) * Math.min(0.14, strike * 0.035);

        // La caisse est rigide : l'autre roue de l'essieu suit un peu
        state.cornerVel[w ^ 1] += strike * 0.12;

        const impactSpeed = absV * 3.6;
        if (impactSpeed > 26) {
          const dmg = Math.max(1, Math.round((impactSpeed - 24) / 14 / vehicle.suspension));
          state.suspensionHealth = Math.max(0, state.suspensionHealth - dmg);
        }
      }
    }
    state.wheelRoadH = [potH[0], potH[1], potH[2], potH[3]];

    const roughnessAmp =
      state.surfaceType === 'laterite' ? 0.032 : state.surfaceType === 'cobble' ? 0.011 : 0.002;
    for (let w = 0; w < 4; w++) {
      const phase = state.z * 2.1 + w * 1.7;
      const roadBump =
        Math.sin(phase) * Math.cos(phase * 0.43) * roughnessAmp * Math.min(1, absV / 4);

      // Quart de véhicule : ressort vers le sol + amortisseur sur la vitesse RELATIVE.
      // Le terme edgeVel transmet le choc des bords du trou par l'amortisseur.
      const edgeVel = potHdot[w] * (potHdot[w] > 0 ? L.edgeGainUp : L.edgeGainDown);
      const bodyTarget = roadBump + potH[w] * L.bodyFollow;
      const springForce =
        -springK * (state.cornerDisp[w] - bodyTarget) -
        damperC * (state.cornerVel[w] - edgeVel);
      state.cornerVel[w] += springForce * subDt;
      state.cornerDisp[w] += state.cornerVel[w] * subDt;

      // Butées de suspension : on tape en fin de course puis ça rebondit
      if (state.cornerDisp[w] > L.bumpStop) {
        state.cornerDisp[w] = L.bumpStop;
        if (state.cornerVel[w] > 0) state.cornerVel[w] *= -0.25;
      } else if (state.cornerDisp[w] < -L.bumpStop) {
        state.cornerDisp[w] = -L.bumpStop;
        if (state.cornerVel[w] < 0) state.cornerVel[w] *= -0.25;
      }

      // La roue pend dans le trou par rapport à la caisse
      state.wheelTravel[w] = roadBump * 0.7 + potH[w] * 0.7 - state.cornerDisp[w] * 0.35;
    }

    const staticSag = -0.028 * (loadRatio - 1.0);
    const avgDisp =
      (state.cornerDisp[0] + state.cornerDisp[1] + state.cornerDisp[2] + state.cornerDisp[3]) * 0.25;
    const frontAvg = (state.cornerDisp[0] + state.cornerDisp[1]) * 0.5;
    const rearAvg = (state.cornerDisp[2] + state.cornerDisp[3]) * 0.5;
    const leftAvg = (state.cornerDisp[0] + state.cornerDisp[2]) * 0.5;
    const rightAvg = (state.cornerDisp[1] + state.cornerDisp[3]) * 0.5;

    const targetPitch =
      (rearAvg - frontAvg) * L.pitchGain +
      THREE.MathUtils.clamp(-accelBody * 0.0045, -0.045, 0.045);
    const targetRoll =
      (rightAvg - leftAvg) * L.rollGain +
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