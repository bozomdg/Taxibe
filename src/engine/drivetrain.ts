import * as THREE from 'three';

/**
 * drivetrain.ts — Chaîne cinématique « My Summer Car » pour les Taxibes.
 *
 * Reprend les mécaniques de conduite de My Summer Car (Amistech Games) :
 *  - clé de contact + démarreur électrique (il faut maintenir la clé pour lancer) ;
 *  - starter (choke) indispensable à froid, qu'il faut repousser une fois chaud,
 *    sinon le moteur se noie et cale ;
 *  - embrayage manuel à point de patinage : pédale relâchée en prise à bas régime = calage ;
 *  - boîte manuelle : passer un rapport sans débrayer fait « craquer » les pignons
 *    (sauf si l'on synchronise les régimes à la volée) ;
 *  - frein moteur, limiteur de régime avec coupure d'allumage ;
 *  - usure du moteur (surrégime, surchauffe, moteur froid malmené) et de
 *    l'embrayage (patinage sous couple) ;
 *  - température d'eau : moteur froid = moins de couple, surchauffe = casse.
 *
 * Le modèle est purement fonctionnel (aucune classe) : l'état est un objet plat
 * que l'on peut copier/inspecter facilement depuis le HUD.
 */

export type EngineState = 'off' | 'cranking' | 'running' | 'stalled';
/** -1 = marche arrière, 0 = point mort, 1..5 = rapports avant */
export type GearPosition = -1 | 0 | 1 | 2 | 3 | 4 | 5;
export type GearLabel = 'R' | 'N' | '1' | '2' | '3' | '4' | '5';

/** Ordre de la grille de vitesses : R, N, 1, 2, 3, 4, 5 */
export const GEAR_ORDER: GearPosition[] = [-1, 0, 1, 2, 3, 4, 5];
/** Température ambiante (Antananarivo, hautes terres) : moteur froid au démarrage. */
export const AMBIENT_TEMP_C = 28;
const NEUTRAL_FX: DrivetrainFx = {
  powerMult: 1, crankStrength: 1, startDelay: 0, heatMult: 1, coolMult: 1, chargePerSec: 0,
  drainPerSec: 0, healthWearPerSec: 0, clutchMult: 1, noRun: false, starve: false
};

export interface DrivetrainSpec {
  /** Ralenti cible à chaud (tr/min) */
  idleRpm: number;
  /** Seuil de calage : sous ce régime, en prise, le moteur s'arrête */
  stallRpm: number;
  /** Début de zone rouge (tr/min) */
  redlineRpm: number;
  /** Coupure d'allumage (tr/min) */
  limiterRpm: number;
  /** Couple maximal (N·m) */
  peakTorqueNm: number;
  /** Inertie vilebrequin + volant moteur (kg·m²) */
  engineInertia: number;
  /** Couple transmissible par un embrayage neuf (N·m) */
  clutchCapacityNm: number;
  /** Rendement de la transmission */
  drivelineEfficiency: number;
  /** Rapports de boîte (5 rapports avant) */
  gearRatios: number[];
  /** Rapport de marche arrière */
  reverseRatio: number;
  /** Rapport de pont */
  finalDrive: number;
  /** Rayon de roue (m) */
  wheelRadius: number;
  /** Masse totale (kg) : sert à ramener l'inertie du véhicule au vilebrequin */
  massKg: number;
  /** Régime imposé par le démarreur (tr/min) */
  starterRpm: number;
  /** Réservoir (litres) — échelle « jeu » de la jauge carburant */
  tankLiters: number;
}

/**
 * Effets de l'entretien (src/engine/maintenance.ts) sur la chaîne cinématique.
 * Valeurs neutres = comportement d'origine : un état sans `fx` roule comme avant.
 */
export interface DrivetrainFx {
  /** 0..1.1 : multiplie le couple moteur (injecteurs, filtres…) */
  powerMult: number;
  /** 0..1 : batterie × démarreur ; sous 0,2 le moteur ne se lance plus */
  crankStrength: number;
  /** secondes de lancement en plus avant que le moteur parte */
  startDelay: number;
  /** multiplie la chaleur produite / l'évacuation de chaleur */
  heatMult: number;
  coolMult: number;
  /** % de batterie rendus par seconde à 1 500 tr/min (alternateur) et consommés moteur tournant */
  chargePerSec: number;
  drainPerSec: number;
  /** points de santé perdus par seconde moteur tournant (huile usée, filtre à air absent…) */
  healthWearPerSec: number;
  /** multiplie le couple que l'embrayage transmet (0 = embrayage absent) */
  clutchMult: number;
  /** pièce vitale absente : le moteur lance mais ne démarre pas, et cale s'il tournait */
  noRun: boolean;
  /** filtre à gazole colmaté : le moteur manque de carburant */
  starve: boolean;
}

export const neutralFx = (): DrivetrainFx => ({
  powerMult: 1,
  crankStrength: 1,
  startDelay: 0,
  heatMult: 1,
  coolMult: 1,
  chargePerSec: 0,
  drainPerSec: 0,
  healthWearPerSec: 0,
  clutchMult: 1,
  noRun: false,
  starve: false
});

export interface DrivetrainState {
  /** posé chaque image par l'entretien ; absent = neutre */
  fx?: DrivetrainFx;
  engineState: EngineState;
  rpm: number;
  gearIndex: GearPosition;
  /** 0 = pédale d'embrayage relâchée (embrayé), 1 = enfoncée à fond (débrayé) */
  clutchPedal: number;
  /** 0..1 : tirette de starter (choke) */
  choke: number;
  /** Moteur noyé (starter laissé tiré moteur chaud) */
  flooded: boolean;
  /** Temps passé à lancer le moteur (s) */
  crankTimer: number;
  /** Temps écoulé depuis le démarrage du moteur (s) : évite de caler pendant l'amorçage */
  runTimer: number;
  /** Temps écoulé sous le seuil de calage (s) */
  stallTimer: number;
  /** Temps passé en sous-régime, embrayé, gaz relâchés (s) : étouffement du moteur */
  lugTimer: number;
  /** Temps d'appui sur la clé quand le moteur tourne (s) */
  ignitionHoldTimer: number;
  /** Panne sèche en cours (s) */
  fuelStarveTimer: number;
  /** Refroidissement (s) */
  coolantTemp: number;
  /** 0..100 */
  engineHealth: number;
  /** 0..1 */
  clutchWear: number;
  /** 0..100 */
  battery: number;
  /** Patinage des roues motrices 0..1 */
  wheelSlip: number;
  /** Glissement d'embrayage 0..1 */
  clutchSlip: number;
  /** Couple moteur instantané (N·m) */
  torqueNm: number;
  /** Couple transmis par l'embrayage (N·m) */
  clutchTorqueNm: number;
  /** Chrono du craquement de boîte (s) */
  grindTimer: number;
  /** Consommation instantanée (L/h) */
  fuelLitersPerHour: number;
}

export interface DrivetrainInputs {
  /** 0..1 papillon des gaz */
  throttle: number;
  /** 0..1 pédale d'embrayage (1 = débrayé) */
  clutch: number;
  /** 0..1 tirette de starter */
  choke: number;
  /** clé de contact maintenue (démarreur si moteur arrêté) */
  key: boolean;
}

export interface DrivetrainEvents {
  started: boolean;
  stalled: boolean;
  /** Passage refusé : les pignons craquent */
  grind: boolean;
  /** Coupure du limiteur de régime */
  limiterCut: boolean;
  /** Moteur en surrégime (zone rouge franchie) */
  overRev: boolean;
  /** Démarreur qui tourne */
  cranking: boolean;
  /** Trop froid pour démarrer sans starter */
  needsChoke: boolean;
  /** Démarrage tenté en prise : le véhicule est projeté et cale */
  lurch: boolean;
  /** Roues motrices qui patinent */
  wheelSpin: boolean;
  /** Panne sèche */
  noFuel: boolean;
  /** Batterie à plat */
  flatBattery: boolean;
  /** Moteur noyé : il faut débrayer et ouvrir les gaz en lançant */
  flooded: boolean;
}

export interface DrivetrainStepResult {
  /** Effort de traction à la roue (N), signé selon le sens du rapport */
  driveForceN: number;
  /** Régime moteur après intégration (tr/min) */
  rpm: number;
  /** Glissement d'embrayage 0..1 */
  clutchSlip: number;
  /** Patinage des roues motrices 0..1 */
  wheelSlip: number;
  /** Consommation de carburant (points de jauge par seconde) */
  fuelPercentPerSecond: number;
  events: DrivetrainEvents;
}

export function createDrivetrainState(): DrivetrainState {
  return {
    fx: neutralFx(),
    engineState: 'off',
    rpm: 0,
    gearIndex: 0,
    clutchPedal: 1,
    choke: 0,
    flooded: false,
    crankTimer: 0,
    runTimer: 0,
    stallTimer: 0,
    lugTimer: 0,
    ignitionHoldTimer: 0,
    fuelStarveTimer: 0,
    coolantTemp: AMBIENT_TEMP_C,
    engineHealth: 100,
    clutchWear: 0,
    battery: 100,
    wheelSlip: 0,
    clutchSlip: 0,
    torqueNm: 0,
    clutchTorqueNm: 0,
    grindTimer: 0,
    fuelLitersPerHour: 0
  };
}

export function gearLabel(index: GearPosition): GearLabel {
  if (index === -1) return 'R';
  if (index === 0) return 'N';
  return String(index) as GearLabel;
}

/** Rapport total (boîte × pont). Négatif en marche arrière. */
export function totalRatioFor(spec: DrivetrainSpec, gearIndex: GearPosition): number {
  if (gearIndex === 0) return 0;
  const gear = gearIndex === -1 ? -spec.reverseRatio : spec.gearRatios[gearIndex - 1];
  return gear * spec.finalDrive;
}

export function clutchEngagementOfPedal(pedal: number): number {
  const p = THREE.MathUtils.clamp(pedal, 0, 1);
  if (p <= 0.22) return 1; // pédale relâchée : embrayé
  if (p >= 0.74) return 0; // débrayé
  // Zone de patinage : la capacité croît en carré quand on relâche la pédale,
  // ce qui laisse une plage fine de « point de patinage » pour démarrer.
  const x = (0.74 - p) / 0.52;
  return THREE.MathUtils.clamp(x * x, 0, 1);
}

/** Courbe de couple normalisée (0..1) : couple plein à mi-régime, effondrement en haut. */
export function torqueCurve01(rpm: number, spec: DrivetrainSpec): number {
  const r = Math.max(0, rpm);
  if (r < 400) return 0.3;
  if (r < spec.idleRpm + 200) {
    return THREE.MathUtils.lerp(0.3, 0.68, (r - 400) / Math.max(1, spec.idleRpm - 200));
  }
  const peakLow = spec.idleRpm + 200;
  const peakHigh = spec.redlineRpm * 0.62;
  if (r < peakHigh) return THREE.MathUtils.lerp(0.68, 1.0, (r - peakLow) / (peakHigh - peakLow));
  if (r <= spec.redlineRpm) {
    return THREE.MathUtils.lerp(1.0, 0.78, (r - peakHigh) / Math.max(1, spec.redlineRpm - peakHigh));
  }
  return Math.max(0.35, 0.78 - ((r - spec.redlineRpm) / 1200) * 0.4);
}

/** Pertes par frottement/pompage : c'est le frein moteur quand on lève le pied. */
function frictionTorque(rpm: number, spec: DrivetrainSpec): number {
  return spec.peakTorqueNm * (0.05 + 0.13 * (rpm / spec.limiterRpm)) + 8;
}

/** Couple moteur instantané (N·m) à un régime donné, selon usure / température / starter. */
function engineTorqueAt(
  state: DrivetrainState,
  spec: DrivetrainSpec,
  throttle: number
): { torque: number; limiterCut: boolean } {
  const rpm = state.rpm;
  const limiterCut = rpm >= spec.limiterRpm;

  const healthMult = 0.5 + 0.5 * THREE.MathUtils.clamp(state.engineHealth / 100, 0, 1);
  const coldMult = 0.82 + 0.18 * THREE.MathUtils.clamp((state.coolantTemp - 10) / 60, 0, 1);
  const overheatMult =
    state.coolantTemp > 105
      ? THREE.MathUtils.clamp(1 - (state.coolantTemp - 105) / 28, 0, 1)
      : 1;
  const chokeBoost = 1 + state.choke * 0.14 * (1 - THREE.MathUtils.clamp(state.coolantTemp / 70, 0, 1));
  const flooding = THREE.MathUtils.clamp((state.coolantTemp - 55) / 35, 0, 1) * state.choke;

  let torque =
    spec.peakTorqueNm *
    torqueCurve01(rpm, spec) *
    healthMult *
    coldMult *
    overheatMult *
    (state.fx?.powerMult ?? 1) *
    chokeBoost *
    (1 - 0.55 * flooding) *
    (0.26 + 0.74 * THREE.MathUtils.clamp(throttle, 0, 1));

  // Régulateur de ralenti : seul le moteur à vide tient son ralenti tout seul.
  const idleTarget = idleRpmTarget(state, spec);
  const idleErr = idleTarget - rpm;
  if (throttle < 0.08 && idleErr > 0) {
    torque += THREE.MathUtils.clamp(spec.peakTorqueNm * (idleErr / 420) * 1.15, 0, spec.peakTorqueNm * 0.42);
  }

  torque -= frictionTorque(rpm, spec);

  // Frein moteur : à papillon fermé, les pertes de pompage s'ajoutent aux
  // frottements. C'est ce qui ralentit la voiture quand on lève le pied en
  // prise, bien plus qu'au point mort. Le terme s'efface sous 1 000 tr/min
  // pour ne pas perturber le ralenti et le lancement.
  const overrun =
    spec.peakTorqueNm *
    0.26 *
    THREE.MathUtils.clamp((rpm - 600) / 700, 0, 1) *
    (1 - THREE.MathUtils.clamp(throttle / 0.12, 0, 1));
  torque -= overrun;

  if (limiterCut) {
    // Coupure d'allumage : plus aucun couple moteur, seul le frein moteur subsiste.
    torque = -frictionTorque(rpm, spec);
  }
  if (flooding > 0.4 && torque > 0) torque *= 0.55;
  if (state.flooded) torque *= 0.35;

  return { torque, limiterCut };
}

export function idleRpmTarget(state: DrivetrainState, spec: DrivetrainSpec): number {
  const coldBonus = 160 * (1 - THREE.MathUtils.clamp((state.coolantTemp - AMBIENT_TEMP_C) / 45, 0, 1));
  return spec.idleRpm + state.choke * 280 + coldBonus;
}

/**
 * Demande un changement de rapport. Renvoie l'éventuel craquement de pignons.
 * Sans embrayage, le rapport ne passe que si le régime est synchronisé (passage « à la volée »).
 */
export function tryShift(
  state: DrivetrainState,
  spec: DrivetrainSpec,
  direction: 1 | -1,
  wheelOmega: number
): { shifted: boolean; grind: boolean; blocked: boolean; floatShift: boolean } {
  const idx = GEAR_ORDER.indexOf(state.gearIndex);
  const nextIdx = THREE.MathUtils.clamp(idx + direction, 0, GEAR_ORDER.length - 1);
  const next = GEAR_ORDER[nextIdx];
  if (next === state.gearIndex) return { shifted: false, grind: false, blocked: true, floatShift: false };

  const speedMs = Math.abs(wheelOmega * spec.wheelRadius);
  // Interdiction d'enclencher la marche arrière en roulant (craquement garanti).
  if (next === -1 && speedMs > 2.2) {
    state.clutchWear = THREE.MathUtils.clamp(state.clutchWear + 0.015, 0, 1);
    state.grindTimer = 0.45;
    return { shifted: false, grind: true, blocked: true, floatShift: false };
  }

  // Moteur arrêté : les pignons ne tournent pas, le rapport passe tout seul.
  if (state.engineState !== 'running' || state.rpm < spec.idleRpm * 0.4) {
    state.gearIndex = next;
    return { shifted: true, grind: false, blocked: false, floatShift: false };
  }

  const engagement = clutchEngagementOfPedal(state.clutchPedal);
  if (engagement <= 0.12) {
    state.gearIndex = next;
    return { shifted: true, grind: false, blocked: false, floatShift: false };
  }

  // Passage à la volée : il faut que le régime colle au rapport visé.
  const targetRatio = Math.abs(totalRatioFor(spec, next));
  const targetRpm = (targetRatio === 0 ? 0 : (Math.abs(wheelOmega) * targetRatio) * 30) / Math.PI;
  const sync = targetRatio === 0 ? 0 : Math.abs(state.rpm - targetRpm);
  if (targetRatio === 0 || sync < 140) {
    state.gearIndex = next;
    state.clutchWear = THREE.MathUtils.clamp(state.clutchWear + 0.008, 0, 1);
    return { shifted: true, grind: false, blocked: false, floatShift: true };
  }

  state.clutchWear = THREE.MathUtils.clamp(state.clutchWear + 0.02, 0, 1);
  state.grindTimer = 0.45;
  return { shifted: false, grind: true, blocked: true, floatShift: false };
}

/**
 * Un pas de simulation de la chaîne cinématique.
 *
 * @param wheelOmega           vitesse angulaire du train moteur (rad/s), déduite de la route
 * @param maxTractionForceN    effort maximal transmissible au sol (adhérence) en Newtons
 * @param fuelAvailable        reste-t-il du carburant
 * @param loadNorm             0..1 : charge (passagers, pente) pour la montée en température
 */
export function stepDrivetrain(
  state: DrivetrainState,
  spec: DrivetrainSpec,
  inputs: DrivetrainInputs,
  wheelOmega: number,
  maxTractionForceN: number,
  fuelAvailable: boolean,
  loadNorm: number,
  dt: number
): DrivetrainStepResult {
  const events: DrivetrainEvents = {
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
    flooded: state.flooded
  };

  const throttle = THREE.MathUtils.clamp(inputs.throttle, 0, 1);
  state.clutchPedal = THREE.MathUtils.clamp(inputs.clutch, 0, 1);
  state.choke = THREE.MathUtils.clamp(inputs.choke, 0, 1);
  state.grindTimer = Math.max(0, state.grindTimer - dt);

  const fx = state.fx ?? NEUTRAL_FX;
  // filtre à gazole colmaté : même effet qu'un réservoir qui se vide
  fuelAvailable = fuelAvailable && !fx.starve;
  // démarreur / batterie faibles : le moteur est lancé plus mollement
  const crankScale = 0.45 + 0.55 * THREE.MathUtils.clamp(fx.crankStrength, 0, 1);

  const ratio = totalRatioFor(spec, state.gearIndex);
  const engagement = clutchEngagementOfPedal(state.clutchPedal);
  const capacity = spec.clutchCapacityNm * (1 - 0.5 * state.clutchWear) * fx.clutchMult;

  // 1. Contact / démarreur -------------------------------------------------
  const keyHeld = inputs.key;
  if (state.engineState === 'running') {
    // Maintenir la clé coupe le contact (comme un vieux diesel) — mais pas
    // pendant l'amorçage : on tient la clé jusqu'à ce que le moteur parte.
    state.ignitionHoldTimer =
      keyHeld && state.runTimer > 1.0 ? state.ignitionHoldTimer + dt : 0;
    if (state.ignitionHoldTimer > 0.45) {
      state.engineState = 'off';
      state.ignitionHoldTimer = 0;
    }
  } else if (keyHeld && state.engineState !== 'cranking') {
    if (state.battery < 4 || fx.crankStrength < 0.2) {
      events.flatBattery = true;
    } else if (!fuelAvailable) {
      events.noFuel = true;
      events.cranking = true; // le démarreur tourne dans le vide
      state.rpm = THREE.MathUtils.lerp(state.rpm, spec.starterRpm * 0.8, Math.min(1, dt * 6));
    } else {
      state.engineState = 'cranking';
      state.crankTimer = 0;
    }
  } else if (!keyHeld && state.engineState === 'cranking') {
    state.engineState = 'off';
    state.crankTimer = 0;
  }

  // 2. Couple moteur -------------------------------------------------------
  let crankTorque = 0;
  if (state.engineState === 'running') {
    const engine = engineTorqueAt(state, spec, throttle);
    crankTorque = engine.torque;
    events.limiterCut = engine.limiterCut;
    events.overRev = state.rpm > spec.redlineRpm + 120;
  } else if (state.engineState === 'cranking') {
    events.cranking = true;
    state.battery = Math.max(0, state.battery - dt * 0.25);
  } else {
    // Moteur arrêté mais embrayé : les roues entraînent le vilebrequin,
    // les pertes de compression freinent le véhicule (frein moteur « mort »).
    crankTorque = -frictionTorque(state.rpm, spec);
  }

  // 3. Embrayage : couple transmis selon le patinage -----------------------
  const engOmega = (state.rpm * Math.PI) / 30;
  const wheelSideOmega = wheelOmega * ratio; // régime équivalent côté vilebrequin
  const delta = engOmega - wheelSideOmega;

  let clutchTorque = 0;
  if (ratio !== 0 && engagement > 0.001) {
    // Formulation implicite : raideur du disque amortie par les inerties en présence.
    const reflectedWheelInertia = Math.max(
      0.08,
      (spec.massKg * spec.wheelRadius * spec.wheelRadius) / Math.max(0.4, ratio * ratio)
    );
    const stiffness = capacity * engagement * 1.35;
    const implicit = stiffness / (1 + stiffness * dt * (1 / spec.engineInertia + 1 / reflectedWheelInertia));
    clutchTorque = THREE.MathUtils.clamp(implicit * delta, -capacity * engagement, capacity * engagement);
  }
  state.clutchTorqueNm = clutchTorque;
  state.clutchSlip = THREE.MathUtils.clamp(
    Math.abs(delta) / 40,
    0,
    1
  );

  // 4. Dynamique du vilebrequin -------------------------------------------
  if (state.engineState === 'cranking') {
    const crankTarget = (spec.starterRpm * crankScale * Math.PI) / 30;
    // Démarreur : moteur électrique raide qui entraîne le vilebrequin.
    crankTorque = (crankTarget - engOmega) * 9 - frictionTorque(state.rpm, spec) * 0.5;
  }

  const netCrankTorque = crankTorque - clutchTorque;
  state.rpm = Math.max(0, state.rpm + ((netCrankTorque / spec.engineInertia) * dt * 30) / Math.PI);
  state.torqueNm = crankTorque;

  // Démarrage effectif : il faut lancer assez longtemps, et le starter à froid.
  if (state.engineState === 'cranking') {
    state.crankTimer += dt;
    const warm = THREE.MathUtils.clamp((state.coolantTemp - 20) / 60, 0, 1);
    const needsChoke = state.choke < 0.22 && warm < 0.55;
    const inGearNoClutch = state.gearIndex !== 0 && engagement > 0.4;
    if (inGearNoClutch && Math.abs(state.rpm) > spec.idleRpm * 0.35) {
      // Démarrage en prise : le véhicule est projeté et le moteur ne peut pas partir.
      events.lurch = true;
      state.crankTimer = 0;
    } else if (needsChoke) {
      events.needsChoke = true;
      if (state.crankTimer > 1.6) state.crankTimer = 0; // ça ne prendra pas : tirez le starter
    } else if (state.rpm > spec.starterRpm * crankScale * 0.85) {
      const needed = 0.45 + fx.startDelay + (state.flooded ? 0.9 : 0) * (1 - 0.6 * throttle);
      const floodedOkToStart = !state.flooded || throttle > 0.6;
      if (state.crankTimer >= needed && floodedOkToStart && !fx.noRun) {
        state.engineState = 'running';
        state.crankTimer = 0;
        state.runTimer = 0;
        state.stallTimer = 0;
        state.ignitionHoldTimer = 0;
        state.flooded = false;
        events.started = true;
      }
    }
  }

  // Moteur noyé : starter laissé tiré alors que le moteur est chaud.
  if (state.engineState === 'running') {
    const flooding = THREE.MathUtils.clamp((state.coolantTemp - 55) / 35, 0, 1) * state.choke;
    if (flooding > 0.65 && state.rpm < spec.idleRpm * 0.9) state.flooded = true;
    // Ouvrir les gaz en grand pendant le lancement désengorge.
    if (state.flooded && throttle > 0.65 && state.rpm > spec.idleRpm * 1.6) {
      state.flooded = false;
    }
    state.coolantTemp = THREE.MathUtils.clamp(state.coolantTemp, AMBIENT_TEMP_C, 130);
  }

  // 5. Calage --------------------------------------------------------------
  if (state.engineState === 'running' && fx.noRun) {
    // injecteurs, batterie… démontés moteur tournant : il s'arrête net
    state.engineState = 'stalled';
    state.stallTimer = 0;
    events.stalled = true;
  }
  if (state.engineState === 'running') {
    state.runTimer += dt;
    const stallRpm =
      spec.stallRpm +
      (state.coolantTemp < 45 ? 70 : 0) +
      (1 - THREE.MathUtils.clamp(state.engineHealth / 100, 0, 1)) * 90 +
      state.choke * 60;
    // Pendant l'amorçage (0,75 s) le régime remonte tout seul : pas de calage.
    if (state.rpm < stallRpm && state.runTimer > 0.75) {
      state.stallTimer += dt;
      if (state.stallTimer > 0.28) {
        state.engineState = 'stalled';
        state.stallTimer = 0;
        state.rpm = Math.max(60, state.rpm);
        events.stalled = true;
      }
    } else {
      state.stallTimer = Math.max(0, state.stallTimer - dt * 2);
    }

    // Calage par sous-régime : lâcher l'embrayage au ralenti, en prise et sans
    // gaz, fait étouffer le moteur (le régulateur de ralenti ne peut pas
    // entraîner la voiture). C'est le calage « My Summer Car » de référence.
    const lugging = state.gearIndex !== 0 && engagement > 0.55 && throttle < 0.16;
    if (lugging && state.rpm < spec.idleRpm * 0.72) {
      state.lugTimer += dt;
      if (state.lugTimer > 0.3) {
        state.engineState = 'stalled';
        state.lugTimer = 0;
        state.stallTimer = 0;
        state.rpm = Math.max(60, state.rpm);
        events.stalled = true;
      }
    } else {
      state.lugTimer = Math.max(0, state.lugTimer - dt * 1.5);
    }

    // Panne sèche : le moteur s'arrête après avoir bafouillé.
    if (!fuelAvailable) {
      events.noFuel = true;
      state.fuelStarveTimer += dt;
      if (state.fuelStarveTimer > 1.4) {
        state.engineState = 'stalled';
        state.fuelStarveTimer = 0;
        events.stalled = true;
      }
    } else {
      state.fuelStarveTimer = 0;
    }
  } else {
    state.stallTimer = 0;
    state.runTimer = 0;
    state.lugTimer = 0;
  }

  // 6. Couple aux roues motrices + adhérence ------------------------------
  let wheelTorque = clutchTorque * ratio * spec.drivelineEfficiency;
  let driveForceN = ratio === 0 ? 0 : wheelTorque / spec.wheelRadius;
  let slip = 0;
  if (maxTractionForceN > 1 && Math.abs(driveForceN) > maxTractionForceN) {
    slip = THREE.MathUtils.clamp((Math.abs(driveForceN) - maxTractionForceN) / maxTractionForceN, 0, 1);
    driveForceN = Math.sign(driveForceN) * maxTractionForceN;
    events.wheelSpin = slip > 0.08;
  }
  state.wheelSlip = THREE.MathUtils.lerp(state.wheelSlip, slip, Math.min(1, dt * 9));
  if (events.wheelSpin) {
    // La roue patine : le régime moteur s'emballe côté vilebrequin.
    state.rpm += Math.abs(slip) * 120 * dt;
  }

  // 7. Usure, température, carburant --------------------------------------
  const slipPower = Math.abs(clutchTorque * delta); // watts dissipés dans le disque
  if (slipPower > 2500) {
    state.clutchWear = THREE.MathUtils.clamp(state.clutchWear + slipPower * 2.6e-7 * dt, 0, 1);
  }

  const rpmNorm = THREE.MathUtils.clamp(state.rpm / spec.limiterRpm, 0, 1);
  const engineOn = state.engineState === 'running';
  // Charge (passagers, galerie de toit) : le moteur chauffe plus vite à plein régime.
  const heat = engineOn
    ? (0.5 + 1.5 * throttle * (0.35 + 0.65 * rpmNorm) + 0.5 * rpmNorm) *
      (1 + THREE.MathUtils.clamp(loadNorm, 0, 1) * 0.3) *
      fx.heatMult
    : 0;
  const airflow = THREE.MathUtils.clamp(Math.abs(wheelOmega * spec.wheelRadius) / 13, 0, 1);
  // ventilateur du radiateur (entraîné par la courroie) : il prend le relais vers 90 °C, sinon l'eau passait
  // 105 °C en ville au pas et le moteur cassait ; un radiateur ou une courroie usés (fx.coolMult) chauffent toujours
  const fan = 0.022 * THREE.MathUtils.smoothstep(state.coolantTemp, 88, 98);
  const cooling = (0.016 + 0.011 * airflow + fan) * Math.max(0, state.coolantTemp - AMBIENT_TEMP_C) * fx.coolMult;
  if (engineOn) {
    // alternateur : recharge selon le régime ; moteur tournant l'allumage et les phares tirent sur la batterie
    const charge = fx.chargePerSec * THREE.MathUtils.clamp(state.rpm / 1500, 0, 1);
    state.battery = THREE.MathUtils.clamp(state.battery + (charge - fx.drainPerSec) * dt, 0, 100);
    state.engineHealth = Math.max(0, state.engineHealth - fx.healthWearPerSec * dt);
  }
  state.coolantTemp = THREE.MathUtils.clamp(state.coolantTemp + (heat - cooling) * dt, AMBIENT_TEMP_C, 132);

  if (rpmNorm > 1) {
    // Surrégime : le limiteur protège, mais taper dedans use le moteur.
    state.engineHealth = Math.max(0, state.engineHealth - (state.rpm - spec.limiterRpm) / 120 * dt * 1.2);
  } else if (state.rpm > spec.redlineRpm) {
    state.engineHealth = Math.max(
      0,
      state.engineHealth - ((state.rpm - spec.redlineRpm) / 120) * dt * 0.7
    );
  }
  if (state.coolantTemp > 105) {
    state.engineHealth = Math.max(0, state.engineHealth - (state.coolantTemp - 105) * 0.35 * dt);
  }
  if (state.coolantTemp < 45 && state.rpm > 3000 && engineOn) {
    state.engineHealth = Math.max(0, state.engineHealth - 1.1 * dt);
  }
  if (events.lurch) {
    state.engineHealth = Math.max(0, state.engineHealth - 0.8 * dt);
  }

  if (engineOn) {
    state.fuelLitersPerHour = 1.5 + (state.rpm / 1000) * (0.9 + 3.4 * throttle);
  } else {
    state.fuelLitersPerHour = 0;
  }
  // Jauge « jeu » : un plein dure ~1 h de conduite soutenue.
  const fuelPercentPerSecond = engineOn
    ? (state.fuelLitersPerHour / Math.max(1, spec.tankLiters * 0.16)) * 100 / 3600
    : 0;
  // (tankLiters*0.16 ≈ 8 L utiles sur la jauge de jeu)

  return {
    driveForceN,
    rpm: state.rpm,
    clutchSlip: state.clutchSlip,
    wheelSlip: state.wheelSlip,
    fuelPercentPerSecond,
    events
  };
}
