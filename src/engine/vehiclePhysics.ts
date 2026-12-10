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
  wheelRoadH: [number, number, number, number];
  /** Dernier choc de lavaka par roue (ms) */
  wheelHitMs: [number, number, number, number];
  /** Hauteur du creux seul (sans rugosité) sous chaque roue, pas précédent : sert à la pente du bord */
  wheelHoleH: [number, number, number, number];
  /** Dernier passage de la roue près d'un creux (ms) : filtre les vraies frappes de lavaka */
  wheelHoleMs: [number, number, number, number];
  /** Moyeu de chaque roue : hauteur (m) et vitesse verticale (m/s) par rapport à l'équilibre statique */
  hubY: [number, number, number, number];
  hubVy: [number, number, number, number];
  /** Charge normale pneu/sol ÷ charge statique (0 = roue en l'air, > 1 = écrasement) */
  wheelLoad: [number, number, number, number];
  /** Adhérence disponible des essieux (1 = pleine ; chute brutalement quand les roues décollent) */
  gripFront: number;
  gripRear: number;
  /** Rappel de direction (rad, + = vers la gauche) dû aux chocs sur les roues avant */
  steerKick: number;
  steerKickVel: number;
  /** Tête du conducteur par rapport à l'habitacle : décalage vertical (m) et bascule (rad, + = vers l'avant) */
  headOffset: number;
  headVel: number;
  headPitch: number;
  headPitchVel: number;
  /** Vibrations haute fréquence ressenties dans l'habitacle (0..1) */
  shake: number;
  /** Part quasi statique (accélération, virage) du tangage / roulis, séparée de la part dynamique des coins */
  chassisPitchSlow: number;
  chassisRollSlow: number;
  /** Choc de roue en cours de suivi : pic de vitesse de compression (m/s) et talonnage (0/1) */
  hitPeak: [number, number, number, number];
  hitBottom: [number, number, number, number];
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
  /** tronçon pavé (quartier), en plus des lignes entièrement pavées */
  isCobble?: (z: number) => boolean;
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
    wheelHoleH: [0, 0, 0, 0],
    wheelHoleMs: [-1e9, -1e9, -1e9, -1e9],
    hubY: [0, 0, 0, 0],
    hubVy: [0, 0, 0, 0],
    wheelLoad: [1, 1, 1, 1],
    gripFront: 1,
    gripRear: 1,
    steerKick: 0,
    steerKickVel: 0,
    headOffset: 0,
    headVel: 0,
    headPitch: 0,
    headPitchVel: 0,
    shake: 0,
    chassisPitchSlow: 0,
    chassisRollSlow: 0,
    hitPeak: [0, 0, 0, 0],
    hitBottom: [0, 0, 0, 0],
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
  /** Détail du choc de lavaka le plus fort de ce pas (null si aucun) */
  lavakaImpact: LavakaImpact | null;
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

/** Réglages des lavakas : profil du creux, détection des chocs et ressenti (gains « arcade » assumés) */
const LAVAKA_PHYS = {
  rimScale: 1.12,       // rayon du bol = radius × 1.12 (identique au décor 3D)
  wallExp: 0.85,        // < 1 : fond plat et bord quasi vertical (le décor 3D utilise le même profil)
  strikeV: 1.0,         // vitesse de compression (m/s) à partir de laquelle on compte un choc
  rehitMs: 350,         // délai mini entre deux chocs sur la même roue
  holeMemoryMs: 450,    // un choc ne compte que si la roue a touché un creux depuis moins de ça
  dragGain: 7,          // gain de la force longitudinale du bord (réel ≈ 1 km/h perdu ; le jeu en veut 3 à 10)
  yawGain: 1.6,         // gain du couple d'embardée
  kickGain: 0.0005,     // rad/s de rappel de direction par N·s de choc (part impulsive) sur une roue avant
  kickOmega: 17,        // pulsation du rappel de direction (rad/s)
  kickZeta: 0.3,
  kickMax: 0.11,        // rappel de direction maxi (rad)
  headGain: 1.25,       // gain de l'inertie de la tête (vertical)
  headOmega: 24,        // pulsation tête/cou (≈ 3.8 Hz)
  headZeta: 0.3,
  severityMax: 1.8      // plafond de sévérité envoyée à la caméra / au son
};

/** Suspension : 4 coins masse suspendue + ressort + amortisseur + butées, et 4 roues (masse non suspendue + pneu) */
const SUSP = {
  frontShare: 0.54,     // part du poids portée par l'essieu avant
  unsprungFront: 55,    // roue + pneu + moyeu + freins (kg)
  unsprungRear: 78,     // essieu arrière rigide, plus lourd (kg)
  stiffMul: 1.7,        // multiplicateur de raideur appliqué à la fiche véhicule
  zetaComp: 0.36,       // amortissement relatif en compression
  zetaReb: 0.56,        // en détente : plus ferme (freine la chute de la roue) mais pas trop : une
                        // dissymétrie forte « enfonce » la caisse sur route rugueuse
  blowComp: 5400,       // N : plafond de l'amortisseur (clapet de décharge)
  blowReb: 8200,
  bumpTravel: 0.115,    // course de compression avant butée (m), à charge nominale
  droopTravel: 0.10,    // course de détente avant la sangle (m)
  stopK: 4,             // raideur de butée = stopK × raideur du ressort, progressive (voir stopSoft)
  stopSoft: 0.03,       // longueur (m) sur laquelle la butée double de raideur
  stopC: 2600,          // amortissement du caoutchouc de butée, dans les deux sens (N·s/m)
  arbFrac: 0.55,        // barre anti-roulis (× raideur du ressort)
  tireK: 230000,        // raideur verticale du pneu (N/m)
  tireC: 650,           // amortissement du pneu (N·s/m)
  innerDt: 0.0035       // pas d'intégration interne (s) : les butées sont raides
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

/**
 * Profil en bol d'un lavaka (0 = hors du trou, 1 = fond) au point (dx, dz) du centre.
 * PARTAGÉ avec le décor 3D (malagasyWorld.potholeBowl) : le creux qu'on voit est le creux qu'on sent.
 */
export function lavakaBowl(radius: number, zPos: number, dx: number, dz: number): number {
  const dist = Math.hypot(dx, dz);
  if (dist > radius * 1.9) return 0;
  const ang = Math.atan2(dz, dx);
  const rimJitter =
    1 + 0.16 * Math.sin(ang * 3 + zPos * 0.37) + 0.09 * Math.sin(ang * 7 + zPos * 0.11);
  const t = dist / (radius * LAVAKA_PHYS.rimScale * rimJitter);
  if (t >= 1) return 0;
  return Math.pow(1 - t * t, LAVAKA_PHYS.wallExp);
}

/** Profondeur réelle du creux (m) : même formule que potholeSpecs si le collider n'en porte pas. */
function lavakaDepth(ph: PotholeCollider): number {
  return ph.depth ?? 0.14 + Math.abs(Math.sin(ph.zPos * 0.37)) * 0.1;
}

interface NearHole {
  ph: PotholeCollider;
  /** abscisse monde du centre (la route peut être oblique : on compare en repère monde) */
  hx: number;
  depth: number;
}

/** Hauteur (≤ 0) du sol dû aux creux au point (lane, z), en repère monde. */
function holeHeight(near: NearHole[], road: RoadQuery, lane: number, z: number): number {
  const wx = road.getRoadX(z) + lane;
  let h = 0;
  for (const n of near) {
    const b = lavakaBowl(n.ph.radius, n.ph.zPos, wx - n.hx, z - n.ph.zPos);
    if (b > 0) h = Math.min(h, -n.depth * b);
  }
  return h;
}

/** Points d'échantillonnage de l'arc de contact du pneu (fraction du rayon) et rehaussement du cercle. */
const ENV_F = [-0.7, -0.35, 0, 0.35, 0.7];
const ENV_ARC = ENV_F.map((f) => Math.sqrt(1 - f * f) - 1);

/**
 * Hauteur du sol « vue par le moyeu » : enveloppe du cercle du pneu sur le profil.
 * Le pneu ne descend pas dans un trou plus étroit que lui et enjambe les arêtes.
 */
function tireEnvelope(
  near: NearHole[],
  road: RoadQuery,
  lane: number,
  z: number,
  fwdL: number,
  fwdZ: number,
  R: number
): number {
  if (near.length === 0) return 0;
  let best = -Infinity;
  for (let k = 0; k < ENV_F.length; k++) {
    const o = ENV_F[k] * R;
    const h = holeHeight(near, road, lane + fwdL * o, z + fwdZ * o) + ENV_ARC[k] * R;
    if (h > best) best = h;
  }
  return best;
}

/** Poids des 4 coins dans l'accélération ressentie au siège du conducteur (avant gauche, en cabine avancée). */
const SEAT_W = [0.55, 0.15, 0.2, 0.1];

/** Adhérence d'une roue selon sa charge relative : pleine tant que la roue porte, nulle en l'air. */
function gripOfLoad(r: number): number {
  return r >= 0.45 ? 1 : Math.max(0.08, r / 0.45);
}

/** Tampons de calcul réutilisés (pas d'allocation dans la boucle de simulation). */
const SC = {
  ms: [0, 0, 0, 0], mu: [0, 0, 0, 0], k: [0, 0, 0, 0], cc: [0, 0, 0, 0], cr: [0, 0, 0, 0],
  n0: [0, 0, 0, 0], bump: [0, 0, 0, 0], droop: [0, 0, 0, 0], arb: [0, 0, 0, 0], d0: [0, 0, 0, 0],
  lane: [0, 0, 0, 0], z: [0, 0, 0, 0], yl: [0, 0, 0, 0], zf: [0, 0, 0, 0],
  g0: [0, 0, 0, 0], g1: [0, 0, 0, 0], h0: [0, 0, 0, 0], h1: [0, 0, 0, 0],
  c: [0, 0, 0, 0], cd: [0, 0, 0, 0], sumN: [0, 0, 0, 0], jx: [0, 0, 0, 0], jxe: [0, 0, 0, 0],
  cdMax: [0, 0, 0, 0], nMax: [0, 0, 0, 0],
  near: [] as NearHole[]
};

/** Choc de lavaka rapporté par la physique (pour le son, la caméra et l'usure). */
export interface LavakaImpact {
  /** Vitesse de compression de la suspension au pic du choc (m/s) */
  peakSpeed: number;
  /** Suspension arrivée en butée (talonnage) */
  bottomed: boolean;
  /** Sévérité 0.25..1.8 (caméra / son) */
  severity: number;
  /** Roue touchée : 0 AVG, 1 AVD, 2 ARG, 3 ARD */
  wheel: number;
  /** Vitesse du véhicule à l'impact (km/h) */
  speedKmh: number;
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
  let lavakaImpact: LavakaImpact | null = null;

  // Paramètres de chaque coin (AVG, AVD, ARG, ARD) : masses, ressort, amortisseurs, butées.
  // La raideur est fixée à la charge nominale : chargé, le véhicule s'affaisse, rebondit plus
  // lentement et approche des butées ; des amortisseurs fatigués (santé basse) rebondissent plus.
  {
    const hp = THREE.MathUtils.clamp(state.suspensionHealth / 100, 0, 1);
    const healthSpring = 0.82 + 0.18 * hp;
    const dampScale = (damperC / 8.6) * (0.4 + 0.6 * hp);
    for (let w = 0; w < 4; w++) {
      const front = w < 2;
      const share = front ? SUSP.frontShare : 1 - SUSP.frontShare;
      const mu = front ? SUSP.unsprungFront : SUSP.unsprungRear;
      const ms = Math.max(150, (totalMass * share) / 2 - mu);
      const msDesign = (baseMass * share) / 2 - mu;
      const k = springK * SUSP.stiffMul * msDesign * healthSpring;
      const sagExtra = (Math.max(0, ms - msDesign) * 9.81) / k;
      SC.ms[w] = ms;
      SC.mu[w] = mu;
      SC.k[w] = k;
      SC.cc[w] = 2 * SUSP.zetaComp * Math.sqrt(k * ms) * dampScale;
      SC.cr[w] = 2 * SUSP.zetaReb * Math.sqrt(k * ms) * dampScale;
      SC.n0[w] = (ms + mu) * 9.81;
      SC.d0[w] = SC.n0[w] / SUSP.tireK;
      SC.bump[w] = Math.max(0.03, SUSP.bumpTravel - sagExtra);
      SC.droop[w] = SUSP.droopTravel + sagExtra;
      SC.arb[w] = SUSP.arbFrac * k;
    }
  }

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
    } else if (isCobbleLine || road.isCobble?.(state.z)) {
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
    // Roue délestée (en l'air dans un creux) = adhérence qui s'effondre, puis revient avec la relaxation du pneu
    const gripF = state.gripFront;
    const gripR = state.gripRear;
    const steerEff = state.steerAngle + state.steerKick;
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
        // pied levé, la boîte passe dès 2 300 tr/min (la 1re ne hurlait plus à 3 000 tr/min au pas en ville),
        // seulement si le rapport suivant reste au-dessus du rétrogradage (1 350 tr/min) : pas de pompage
        const nextRpm = drive.gearIndex < 5 ? (rpmAtGear * spec.gearRatios[drive.gearIndex]) / spec.gearRatios[drive.gearIndex - 1] : 0;
        const wantsUp = drive.gearIndex < 5 && (rpmAtGear > 3300 || (throttleAmount < 0.5 && rpmAtGear > 2300 && nextRpm > 1450));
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
    // boîte assistée : comme un convertisseur de couple, le moteur plafonne vers 2 600 tr/min tant que le taxi-be
    // n'avance pas (bloqué contre un obstacle, gaz à fond, il tapait le rupteur et le moteur cassait)
    const assistGovernor =
      assist && Math.abs(state.vForward) < 1.5 && drive.rpm > 2600
        ? THREE.MathUtils.clamp(1 - (drive.rpm - 2600) / 400, 0, 1)
        : 1;

    // Adhérence du train arrière (propulsion) : transfert de charge + revêtement.
    // Accélérer charge l'arrière (+), freiner le décharge (−).
    const rearWeightN =
      totalMass *
      9.81 *
      (0.46 +
        THREE.MathUtils.clamp(state.longAccel * D.loadTransferPerMs2, -0.14, 0.16));
    const maxTractionForce =
      rearWeightN * surfaceGrip * gripR * (inputs.handbrake ? 0.35 : 1);

    const driveStep = stepDrivetrain(
      drive,
      spec,
      { throttle: drivetrainThrottle * assistGovernor, clutch: clutchPedal, choke: chokeAmount, key: starterKey },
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
    const gripLimitN = totalMass * 9.81 * surfaceGrip * 0.97 * (0.5 * (gripF + gripR));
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
      const alphaFront = Math.atan2(vFrontLat, absV) - steerEff * signV;
      const alphaRear = Math.atan2(vRearLat, absV);

      const corneringStiffF = 135000 * vehicle.handling * surfaceGrip * gripF;
      const corneringStiffR = (inputs.handbrake ? 22000 : 175000) * surfaceGrip * gripR;
      const maxAxleGrip = totalMass * 9.81 * 0.85 * surfaceGrip;

      const fyFront = THREE.MathUtils.clamp(-corneringStiffF * alphaFront, -maxAxleGrip * gripF, maxAxleGrip * gripF);
      const fyRear = THREE.MathUtils.clamp(-corneringStiffR * alphaRear, -maxAxleGrip * gripR, maxAxleGrip * gripR);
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
        (state.vForward * Math.tan(steerEff)) / wheelBase,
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

    // 8. Suspension : 4 coins (masse suspendue + ressort + amortisseur + butées) et 4 roues (masse
    //    non suspendue + pneu), résolus à pas fin. Dans un creux, le ressort comprimé repousse la roue
    //    en détente et la caisse s'affaisse (phase A) ; au bord de sortie le pneu frappe presque à la
    //    verticale : choc vertical, talonnage éventuel, freinage et embardée (phase B) ; puis le ressort
    //    restitue l'énergie en 1 à 3 oscillations amorties (phase C). L'essieu arrière rejoue la même
    //    séquence avec un retard empattement / v, d'où le tangage « en vague ».
    const L = LAVAKA_PHYS;
    const halfT = trackWidth * 0.5;
    const fwdL = dir * sinH;
    const fwdZ = dir * cosH;
    const leftL = dir * cosH;
    const leftZ = -dir * sinH;
    const vAbs8 = Math.abs(state.vForward);
    const sgn8 = state.vForward >= 0 ? 1 : -1;
    const roadH = state.wheelRoadH;

    // Creux proches de la voiture (repère monde)
    const near = SC.near;
    near.length = 0;
    for (const ph of potholes) {
      if (Math.abs(state.z - ph.zPos) > ph.radius * 1.9 + halfWB + wheelRadius + 1.5) continue;
      near.push({ ph, hx: road.getRoadX(ph.zPos) + ph.xPos, depth: lavakaDepth(ph) });
    }

    // Position des 4 roues (cap compris) et hauteur du sol vue par chaque moyeu
    const roughnessAmp =
      state.surfaceType === 'laterite' ? 0.032 : state.surfaceType === 'cobble' ? 0.011 : 0.002;
    for (let w = 0; w < 4; w++) {
      const zf = w < 2 ? halfWB : -halfWB;
      const yl = (w % 2 === 0 ? 1 : -1) * halfT * (w < 2 ? 1 : 0.88);
      SC.zf[w] = zf;
      SC.yl[w] = yl;
      const lane = state.laneOffset + fwdL * zf + leftL * yl;
      const zz = state.z + fwdZ * zf + leftZ * yl;
      SC.lane[w] = lane;
      SC.z[w] = zz;
      const hole = tireEnvelope(near, road, lane, zz, fwdL, fwdZ, wheelRadius);
      const phase = state.z * 2.1 + w * 1.7;
      const roadBump =
        Math.sin(phase) * Math.cos(phase * 0.43) * roughnessAmp * Math.min(1, vAbs8 / 4);
      SC.h1[w] = hole;
      SC.g1[w] = hole + roadBump;
      SC.h0[w] = state.wheelHoleH[w];
      SC.g0[w] = roadH[w];
      if (Math.abs(SC.g1[w] - SC.g0[w]) > 0.45) {
        // téléportation (demi-tour, reset) : pas de vitesse de sol fantôme
        SC.g0[w] = SC.g1[w];
        SC.h0[w] = SC.h1[w];
      }
      if (hole < -0.015) state.wheelHoleMs[w] = nowMs;
    }

    // Intégration interne (symplectique) : les butées et le pneu sont raides
    const nIn = Math.max(1, Math.min(14, Math.ceil(subDt / SUSP.innerDt)));
    const dti = subDt / nIn;
    const invSub = subDt > 1e-5 ? 1 / subDt : 0;
    let aSeatSum = 0;
    let stopDepth = 0;
    for (let w = 0; w < 4; w++) {
      SC.sumN[w] = 0;
      SC.jx[w] = 0;
      SC.jxe[w] = 0;
      SC.cdMax[w] = -1e9;
      SC.nMax[w] = 0;
    }
    for (let it = 0; it < nIn; it++) {
      const lam = (it + 1) / nIn;
      for (let w = 0; w < 4; w++) {
        SC.c[w] = state.hubY[w] - state.cornerDisp[w]; // + = suspension comprimée
        SC.cd[w] = state.hubVy[w] - state.cornerVel[w];
      }
      for (let w = 0; w < 4; w++) {
        const c = SC.c[w];
        const cd = SC.cd[w];
        const k = SC.k[w];

        // Force exercée par la suspension sur la caisse (hors précharge, qui compense le poids)
        let fb = k * c;
        fb += THREE.MathUtils.clamp((cd > 0 ? SC.cc[w] : SC.cr[w]) * cd, -SUSP.blowReb, SUSP.blowComp);
        const xb = c - SC.bump[w];
        if (xb > 0) {
          // butée de compression : raideur progressive + amortissement (le caoutchouc absorbe)
          fb += Math.max(0, SUSP.stopK * k * xb * (1 + xb / SUSP.stopSoft) + SUSP.stopC * cd);
          if (xb > stopDepth) stopDepth = xb;
        }
        const xd = -SC.droop[w] - c;
        if (xd > 0) {
          // sangle de détente : retient la roue en fin de course
          fb -= Math.max(0, SUSP.stopK * k * xd * (1 + xd / SUSP.stopSoft) - SUSP.stopC * cd);
        }
        // barre anti-roulis : un côté qui plonge entraîne l'autre
        fb += SC.arb[w] * (c - SC.c[w ^ 1]);

        // Pneu : contact unilatéral ressort + amortisseur (nul quand la roue décolle)
        const gw = SC.g0[w] + (SC.g1[w] - SC.g0[w]) * lam;
        const gdot = THREE.MathUtils.clamp((SC.g1[w] - SC.g0[w]) * invSub, -14, 14);
        const def = SC.d0[w] + gw - state.hubY[w];
        const nTire =
          def > 0 ? Math.max(0, SUSP.tireK * def + SUSP.tireC * (gdot - state.hubVy[w])) : 0;

        const aBody = fb / SC.ms[w];
        const aHub = (nTire - SC.mu[w] * 9.81 - (SC.ms[w] * 9.81 + fb)) / SC.mu[w];
        state.cornerVel[w] += aBody * dti;
        state.hubVy[w] += aHub * dti;
        state.cornerDisp[w] += state.cornerVel[w] * dti;
        state.hubY[w] += state.hubVy[w] * dti;

        SC.sumN[w] += nTire;
        SC.jx[w] += nTire * dti;
        SC.jxe[w] += Math.max(0, nTire - SC.n0[w]) * dti;
        if (nTire > SC.nMax[w]) SC.nMax[w] = nTire;
        if (cd > SC.cdMax[w]) SC.cdMax[w] = cd;
        if (cd > L.strikeV) {
          if (cd > state.hitPeak[w]) state.hitPeak[w] = cd;
          if (xb > 0.004) state.hitBottom[w] = 1;
        }
        aSeatSum += SEAT_W[w] * aBody;
      }
    }
    for (let w = 0; w < 4; w++) {
      if (
        !Number.isFinite(state.hubY[w] + state.hubVy[w] + state.cornerDisp[w] + state.cornerVel[w])
      ) {
        state.hubY[w] = 0;
        state.hubVy[w] = 0;
        state.cornerDisp[w] = 0;
        state.cornerVel[w] = 0;
      }
      state.hubY[w] = THREE.MathUtils.clamp(state.hubY[w], -0.6, 0.5);
      state.hubVy[w] = THREE.MathUtils.clamp(state.hubVy[w], -14, 14);
      state.cornerDisp[w] = THREE.MathUtils.clamp(state.cornerDisp[w], -0.5, 0.5);
      state.cornerVel[w] = THREE.MathUtils.clamp(state.cornerVel[w], -12, 12);
      roadH[w] = SC.g1[w];
      state.wheelHoleH[w] = SC.h1[w];
      state.wheelLoad[w] = SC.sumN[w] / nIn / SC.n0[w];
    }

    // Adhérence : chute quand la roue est délestée, puis revient avec la relaxation du pneu
    const tgtF = 0.5 * (gripOfLoad(state.wheelLoad[0]) + gripOfLoad(state.wheelLoad[1]));
    const tgtR = 0.5 * (gripOfLoad(state.wheelLoad[2]) + gripOfLoad(state.wheelLoad[3]));
    state.gripFront += (tgtF - state.gripFront) * Math.min(1, subDt * (tgtF < state.gripFront ? 60 : 7));
    state.gripRear += (tgtR - state.gripRear) * Math.min(1, subDt * (tgtR < state.gripRear ? 60 : 7));

    // Effort longitudinal sur le bord : la réaction du pneu est normale à la paroi, donc sa
    // composante horizontale = charge × pente. Freine le véhicule, tire le nez vers le côté du
    // creux (couple d'embardée) et secoue le volant (rappel de direction).
    let jTot = 0;
    let jYaw = 0;
    let jKick = 0;
    if (vAbs8 * subDt > 0.01) {
      for (let w = 0; w < 4; w++) {
        const slope = THREE.MathUtils.clamp((SC.h1[w] - SC.h0[w]) / (vAbs8 * subDt), -1.3, 1.3);
        // charge statique : montée de la paroi, physique réelle ; surcharge du choc : gain « arcade »
        const j = (SC.jx[w] + (L.dragGain - 1) * SC.jxe[w]) * slope;
        jTot += j;
        jYaw += SC.yl[w] * j;
        // le volant ne réagit qu'au choc (surcharge), pas à la simple montée de la paroi
        if (w < 2) jKick += (w === 0 ? 1 : -1) * L.dragGain * SC.jxe[w] * slope;
      }
    }
    const dvLoss = THREE.MathUtils.clamp(jTot / totalMass, -0.5, 1.0);
    if (dvLoss !== 0) {
      const vBefore = state.vForward;
      state.vForward -= sgn8 * dvLoss;
      if (vBefore * state.vForward < 0) state.vForward = 0; // un choc ne fait pas reculer
    }
    const yawInertia8 = totalMass * (wheelBase * wheelBase + trackWidth * trackWidth) * 0.22;
    state.yawRate = THREE.MathUtils.clamp(
      state.yawRate + (sgn8 * jYaw * L.yawGain) / yawInertia8,
      -0.8,
      0.8
    );
    state.steerKickVel += sgn8 * jKick * L.kickGain;
    const wk = L.kickOmega;
    state.steerKickVel +=
      (-wk * wk * state.steerKick - 2 * L.kickZeta * wk * state.steerKickVel) * subDt;
    state.steerKick += state.steerKickVel * subDt;
    if (Math.abs(state.steerKick) > L.kickMax) {
      state.steerKick = Math.sign(state.steerKick) * L.kickMax;
      state.steerKickVel *= 0.3;
    }

    // Ressenti du conducteur : la tête (masse sur ressort) est en retard sur l'habitacle.
    // Caisse qui chute → la tête « flotte » ; choc vers le haut → elle s'enfonce.
    const aSeat = aSeatSum / nIn;
    const hw = L.headOmega;
    state.headVel +=
      (-aSeat * L.headGain - hw * hw * state.headOffset - 2 * L.headZeta * hw * state.headVel) * subDt;
    state.headOffset = THREE.MathUtils.clamp(state.headOffset + state.headVel * subDt, -0.075, 0.075);
    const hpEq = THREE.MathUtils.clamp(dvLoss * invSub * 0.0025 - state.longAccel * 0.002, -0.09, 0.09);
    const hpw = 18;
    state.headPitchVel += (hpw * hpw * (hpEq - state.headPitch) - 2 * 0.35 * hpw * state.headPitchVel) * subDt;
    state.headPitch += state.headPitchVel * subDt;
    let hf = 0;
    for (let w = 0; w < 4; w++) hf = Math.max(hf, (SC.nMax[w] / SC.n0[w] - 1.8) / 6);
    hf += THREE.MathUtils.clamp(stopDepth * 8, 0, 0.6);
    state.shake = Math.max(state.shake * Math.exp(-subDt * 9), THREE.MathUtils.clamp(hf, 0, 1));

    // Fin de choc : on rapporte le pic de compression (vitesse d'impact) et le talonnage
    for (let w = 0; w < 4; w++) {
      if (state.hitPeak[w] <= 0 || SC.cdMax[w] >= L.strikeV * 0.7) continue;
      const peak = state.hitPeak[w];
      const bottomed = state.hitBottom[w] > 0;
      state.hitPeak[w] = 0;
      state.hitBottom[w] = 0;
      if (
        vAbs8 <= 0.8 ||
        nowMs - state.wheelHitMs[w] <= L.rehitMs ||
        nowMs - state.wheelHoleMs[w] >= L.holeMemoryMs
      ) {
        continue;
      }
      state.wheelHitMs[w] = nowMs;
      let nearest: NearHole | null = null;
      for (const n of near) {
        if (!nearest || Math.abs(n.ph.zPos - SC.z[w]) < Math.abs(nearest.ph.zPos - SC.z[w])) nearest = n;
      }
      if (nearest) nearest.ph.lastHitTime = nowMs;

      const severity = THREE.MathUtils.clamp(0.22 + 0.3 * peak + (bottomed ? 0.55 : 0), 0.25, L.severityMax);
      hitLavakaSeverity = Math.max(hitLavakaSeverity, severity);
      if (!lavakaImpact || severity > lavakaImpact.severity) {
        lavakaImpact = { peakSpeed: peak, bottomed, severity, wheel: w, speedKmh: vAbs8 * 3.6 };
      }
      // Usure mécanique : talonner à vitesse moyenne détruit lames de ressort et rotules ; au pas
      // la roue entre doucement, à haute vitesse elle ne fait qu'effleurer l'arête (usure en cloche)
      const kmh = vAbs8 * 3.6;
      if (bottomed && kmh > 20) {
        const bell = Math.exp(-(((kmh - 42) / 30) ** 2));
        // ≈ 1.7 point par roue au pic (l'ancien modèle : 1) ; fractionnaire, l'interface arrondit
        const dmg = (1.5 * bell) / vehicle.suspension;
        if (dmg > 0.05) state.suspensionHealth = Math.max(0, state.suspensionHealth - dmg);
      }
    }

    // Pose de la caisse : tangage / roulis / pompage issus des 4 coins (pas de lissage :
    // c'est lui qui rendrait le choc mou), plus la part quasi statique (accélération, virage).
    const zb = state.cornerDisp;
    const frontAvg = (zb[0] + zb[1]) * 0.5;
    const rearAvg = (zb[2] + zb[3]) * 0.5;
    const leftAvg = (zb[0] + zb[2]) * 0.5;
    const rightAvg = (zb[1] + zb[3]) * 0.5;
    const staticSag = -0.028 * (loadRatio - 1.0);
    const slowPitchT = THREE.MathUtils.clamp(-accelBody * 0.0045, -0.045, 0.045);
    const slowRollT = THREE.MathUtils.clamp(
      -state.lateralG * 0.14 * (0.85 + loadRatio * 0.25),
      -0.11,
      0.11
    );
    state.chassisPitchSlow += (slowPitchT - state.chassisPitchSlow) * Math.min(1, subDt * 12);
    state.chassisRollSlow += (slowRollT - state.chassisRollSlow) * Math.min(1, subDt * 12);
    state.chassisHeave = staticSag + (frontAvg + rearAvg) * 0.5;
    // rotation.x > 0 = nez qui plonge ; rotation.z > 0 = côté gauche (+x) qui monte
    state.chassisPitch = (rearAvg - frontAvg) / wheelBase + state.chassisPitchSlow;
    state.chassisRoll = (leftAvg - rightAvg) / trackWidth + state.chassisRollSlow;
    // Les roues sont attachées à la route (pas à la caisse) : leur hauteur = celle du moyeu
    for (let w = 0; w < 4; w++) {
      state.wheelTravel[w] = THREE.MathUtils.clamp(state.hubY[w], -0.32, 0.25);
    }
  }

  return {
    hitLavakaSeverity,
    lavakaImpact,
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