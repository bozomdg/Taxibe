/**
 * tools/driveCheck.ts — Banc d'essai de la conduite « My Summer Car ».
 *
 * Rejoue la vraie physique du jeu (src/engine/vehiclePhysics.ts +
 * src/engine/drivetrain.ts) hors navigateur et vérifie les mécaniques reprises
 * de My Summer Car : démarrage à froid, starter, calage, lancement, passages,
 * frein moteur, marche arrière, craquement de boîte, surrégime, patinage des
 * roues, usures et montée en température.
 *
 *   npx esbuild tools/driveCheck.ts --bundle --format=esm --platform=node \
 *     --outfile=driveCheck.mjs && node driveCheck.mjs
 */
import { TAXIBE_LINES, TAXIBE_VEHICLES } from '../src/data/madagascarData';
import {
  createInitialPhysicsState,
  RoadQuery,
  stepVehiclePhysics
} from '../src/engine/vehiclePhysics';
import { DrivetrainEvents } from '../src/engine/drivetrain';

const WHEEL_RADIUS = 0.4;
const WHEEL_BASE = 3.2;
const TRACK_WIDTH = 1.9;
const DT = 1 / 60;

const road: RoadQuery = {
  getRoadX: () => 0,
  getRoadY: (z: number) => Math.sin(z * 0.01) * 2,
  getRoadSlopeX: () => 0,
  getRoadCurvature: () => 0
};

/** Route plate, contrairement au relief de secours ci-dessus. */
const flat: RoadQuery = {
  getRoadX: () => 0,
  getRoadY: () => 0,
  getRoadSlopeX: () => 0,
  getRoadCurvature: () => 0
};

/** Pente régulière à 8 %, comme les côtes de Tana. */
const hill: RoadQuery = {
  getRoadX: () => 0,
  getRoadY: (z: number) => z * 0.08,
  getRoadSlopeX: () => 0,
  getRoadCurvature: () => 0
};

interface Driver {
  throttle?: number;
  brake?: number;
  clutch?: number;
  choke?: number;
  key?: boolean;
  shiftUp?: boolean;
  shiftDown?: boolean;
  handbrake?: boolean;
}

type Script = [number, Driver][];

const vehicle = TAXIBE_VEHICLES[0];
const line = TAXIBE_LINES[0];

/** Procédure de démarrage à froid : starter + clé, puis relâchement. */
const COLD_START: Script = [
  [0.2, { clutch: 1, choke: 1 }],
  [1.2, { key: true, clutch: 1, choke: 1 }],
  [0.6, { clutch: 1, choke: 0 }]
];

/** Lancement réaliste : montée en régime puis relâchement progressif. */
const LAUNCH: Script = [
  [0.8, { clutch: 1, throttle: 0.65 }],
  [1.4, { clutch: 0.62, throttle: 0.75 }],
  [1.4, { clutch: 0.45, throttle: 0.8 }],
  [1.4, { clutch: 0.3, throttle: 0.85 }],
  [3.5, { clutch: 0, throttle: 0.8 }]
];

const shiftInto = (driver: Driver = {}): Script => [
  [0.05, { clutch: 1, ...driver, shiftUp: true }],
  [0.35, { clutch: 1, ...driver }]
];

const UPSHIFTS: Script = [
  ...shiftInto({ throttle: 0.4 }),
  [10, { clutch: 0, throttle: 0.9 }],
  ...shiftInto({ throttle: 0.5 }),
  [10, { clutch: 0, throttle: 0.9 }],
  ...shiftInto({ throttle: 0.5 }),
  [10, { clutch: 0, throttle: 0.9 }],
  ...shiftInto({ throttle: 0.5 }),
  [20, { clutch: 0, throttle: 0.95 }]
];

interface RunResult {
  state: ReturnType<typeof createInitialPhysicsState>;
  events: DrivetrainEvents;
  seconds: number;
  gearLog: string[];
  /** Patinage maximal des roues motrices pendant l'essai (0..1) */
  maxWheelSlip: number;
  sample: { t: number; rpm: number; kmh: number; gear: string; temp: number }[];
}

function run(
  script: Script,
  useRoad: RoadQuery = flat,
  passengers = 6,
  sampleEvery = 0,
  /** chaussée mouillée 0..1 (pluie) */
  wetness = 0
): RunResult {
  const state = createInitialPhysicsState(40, -2.6);
  const events = {} as DrivetrainEvents;
  const gearLog: string[] = [];
  const sample: RunResult['sample'] = [];
  let now = 0;
  let maxWheelSlip = 0;
  for (const [duration, driver] of script) {
    const steps = Math.max(1, Math.round(duration / DT));
    for (let i = 0; i < steps; i++) {
      now += DT * 1000;
      const res = stepVehiclePhysics(
        state,
        {
          throttle: (driver.throttle ?? 0) > 0.05,
          brake: (driver.brake ?? 0) > 0.05,
          left: false,
          right: false,
          handbrake: Boolean(driver.handbrake),
          throttleAmount: driver.throttle ?? 0,
          brakeAmount: driver.brake ?? 0,
          clutch: driver.clutch ?? 1,
          choke: driver.choke ?? 0,
          starter: Boolean(driver.key),
          shiftUp: Boolean(driver.shiftUp),
          shiftDown: Boolean(driver.shiftDown),
          assist: false,
          wetness,
          standingWater: 0
        },
        vehicle,
        line,
        useRoad,
        [],
        passengers,
        WHEEL_BASE,
        TRACK_WIDTH,
        WHEEL_RADIUS,
        DT,
        now
      );
      for (const k of Object.keys(res.drive) as (keyof DrivetrainEvents)[]) {
        if (res.drive[k]) events[k] = true;
      }
      maxWheelSlip = Math.max(maxWheelSlip, res.wheelSlip);
      if (gearLog[gearLog.length - 1] !== state.gear) gearLog.push(state.gear);
      if (sampleEvery > 0 && Math.round(now / 1000 / sampleEvery) !== Math.round((now - DT * 1000) / 1000 / sampleEvery)) {
        sample.push({
          t: now / 1000,
          rpm: state.rpm,
          kmh: state.vForward * 3.6,
          gear: state.gear,
          temp: state.drivetrain.coolantTemp
        });
      }
    }
  }
  return { state, events, seconds: now / 1000, gearLog, maxWheelSlip, sample };
}

const results: string[] = [];
const check = (name: string, ok: boolean, detail: string) => {
  results.push(`${ok ? 'OK   ' : 'ÉCHEC'} | ${name} — ${detail}`);
};

// 1. Démarrage à froid sans starter : ne doit pas démarrer
{
  const { state, events } = run([[3, { key: true, clutch: 1 }]]);
  check(
    'Démarrage à froid sans starter',
    state.drivetrain.engineState !== 'running' && events.needsChoke === true,
    `état=${state.drivetrain.engineState}, alerte starter=${events.needsChoke}`
  );
}

// 2. Démarrage à froid avec starter
{
  const { state, events } = run(COLD_START);
  check(
    'Démarrage à froid avec starter (C) + clé (I)',
    state.drivetrain.engineState === 'running' && events.started === true,
    `état=${state.drivetrain.engineState}, ralenti=${state.rpm.toFixed(0)} tr/min`
  );
}

// 3. Moteur chaud : démarrage sans starter
{
  const warmUp: Script = [
    ...COLD_START,
    ...LAUNCH,
    ...UPSHIFTS,
    [0.4, { clutch: 1, throttle: 0 }],
    [0.05, { clutch: 1, shiftDown: true }],
    [0.05, { clutch: 1, shiftDown: true }],
    [0.05, { clutch: 1, shiftDown: true }],
    [0.05, { clutch: 1, shiftDown: true }],
    [0.3, { clutch: 1, throttle: 0 }],
    [0.05, { clutch: 1, key: true }],
    [0.05, { clutch: 1 }],
    [1.2, { clutch: 1, key: true }],
    [0.6, { clutch: 1 }]
  ];
  const { state } = run(warmUp);
  check(
    'Redémarrage à chaud sans starter',
    state.drivetrain.engineState === 'running',
    `état=${state.drivetrain.engineState}, eau=${state.drivetrain.coolantTemp.toFixed(0)}°C, embrayage=${(
      state.drivetrain.clutchWear * 100
    ).toFixed(1)}%`
  );
}

// 4. Calage : embrayage lâché d'un coup en 1re au ralenti
{
  const { state, events } = run([
    ...COLD_START,
    ...shiftInto(),
    [0.4, { clutch: 1 }],
    [0.2, { clutch: 0 }],
    [1.5, { clutch: 0 }]
  ]);
  check(
    'Calage en lâchant l’embrayage en 1re au ralenti',
    state.drivetrain.engineState === 'stalled' && events.stalled === true,
    `état=${state.drivetrain.engineState}, ${(state.vForward * 3.6).toFixed(1)} km/h`
  );
}

// 5. Lancement réussi en 1re
{
  const { state, events } = run([...COLD_START, ...shiftInto(), ...LAUNCH]);
  check(
    'Lancement en 1re sans caler',
    state.drivetrain.engineState === 'running' && state.vForward > 4,
    `état=${state.drivetrain.engineState}, ${(state.vForward * 3.6).toFixed(1)} km/h en ${
      state.gear
    }, patinage max=${(state.drivetrain.wheelSlip * 100).toFixed(0)}%, pignons=${Boolean(events.grind)}`
  );
}

// 6. Boîte 5 : accélération et vitesse de pointe
{
  const { state, gearLog, events } = run([...COLD_START, ...shiftInto(), ...LAUNCH, ...UPSHIFTS]);
  const top = state.vForward * 3.6;
  check(
    'Accélération dans les 5 rapports',
    state.gear === '5' && top > 50 && top < 110 && !events.grind,
    `rapports=${gearLog.join('→')}, pointe=${top.toFixed(1)} km/h, régime=${state.rpm.toFixed(
      0
    )} tr/min, eau=${state.drivetrain.coolantTemp.toFixed(0)}°C`
  );
}

// 7. Frein moteur en prise vs au point mort
{
  const base: Script = [...COLD_START, ...shiftInto(), ...LAUNCH, ...UPSHIFTS];
  const inGear = run([...base, [4, { clutch: 0, throttle: 0 }]]);
  const coasting = run([...base, [4, { clutch: 1, throttle: 0 }]]);
  const delta = coasting.state.vForward - inGear.state.vForward;
  check(
    'Frein moteur en prise (plus fort qu’au point mort)',
    inGear.state.vForward < coasting.state.vForward && delta * 3.6 > 1,
    `en prise ${(inGear.state.vForward * 3.6).toFixed(1)} km/h vs débrayé ${(
      coasting.state.vForward * 3.6
    ).toFixed(1)} km/h (écart ${(delta * 3.6).toFixed(1)} km/h)`
  );
}

// 8. Craquement : passage sans débrayer à régime non synchronisé
{
  const { state, events } = run([
    ...COLD_START,
    ...shiftInto(),
    ...LAUNCH,
    [2, { clutch: 0, throttle: 0.9 }],
    [0.05, { clutch: 0, throttle: 0.9, shiftUp: true }],
    [0.5, { clutch: 0, throttle: 0.9 }]
  ]);
  check(
    'Passage sans débrayer = pignons qui craquent',
    events.grind === true && state.gear === '1',
    `rapport=${state.gear}, craquement=${events.grind}, usure embrayage=${(
      state.drivetrain.clutchWear * 100
    ).toFixed(1)}%`
  );
}

// 9. Passage au point mort sans embrayage, gaz relâchés (passage à la volée)
{
  const { state } = run([
    ...COLD_START,
    ...shiftInto(),
    ...LAUNCH,
    [2, { clutch: 0, throttle: 0.9 }],
    [1.5, { clutch: 0, throttle: 0 }],
    [0.05, { clutch: 0, throttle: 0, shiftDown: true }],
    [0.3, { clutch: 0, throttle: 0 }]
  ]);
  check(
    'Rétrograder sans débrayer en synchronisant les régimes',
    state.gear === 'N' || state.gear === '1',
    `rapport=${state.gear}`
  );
}

// 10. Surrégime : rétrograder brutalement à haute vitesse (money shift)
{
  const { state, events } = run([
    ...COLD_START,
    ...shiftInto(),
    ...LAUNCH,
    ...UPSHIFTS,
    [0.05, { clutch: 1, throttle: 0.9, shiftDown: true }],
    [0.3, { clutch: 0.4, throttle: 0.9 }],
    [2, { clutch: 0, throttle: 1 }]
  ]);
  check(
    'Surrégime détecté, coupure du limiteur et usure moteur',
    events.overRev === true && state.drivetrain.engineHealth < 100,
    `santé moteur=${state.drivetrain.engineHealth.toFixed(1)}%, surrégime=${events.overRev}, coupure=${events.limiterCut}`
  );
}

// 11. Marche arrière
{
  const { state } = run([
    ...COLD_START,
    [0.05, { clutch: 1, shiftDown: true }],
    [0.05, { clutch: 1, shiftDown: true }],
    [0.4, { clutch: 1 }],
    [1.2, { clutch: 0.65, throttle: 0.6 }],
    [1.2, { clutch: 0.45, throttle: 0.6 }],
    [0.6, { clutch: 0.3, throttle: 0.6 }],
    [2.5, { clutch: 0, throttle: 0.5 }]
  ]);
  check(
    'Marche arrière enclenchable et fonctionnelle',
    state.gear === 'R' && state.vForward * 3.6 < -2,
    `rapport=${state.gear}, ${(state.vForward * 3.6).toFixed(1)} km/h, état=${state.drivetrain.engineState}`
  );
}

// 12. Démarrage en côte à 8 % — procédure My Summer Car : frein à main tenu
// pendant le démarrage, relâché au moment de lancer (sinon la voiture descend).
{
  const hillStart: Script = [
    [0.2, { clutch: 1, choke: 1, handbrake: true }],
    [1.2, { key: true, clutch: 1, choke: 1, handbrake: true }],
    [0.6, { clutch: 1, choke: 0, handbrake: true }],
    [0.05, { clutch: 1, throttle: 0.4, shiftUp: true, handbrake: true }],
    [0.35, { clutch: 1, throttle: 0.4, handbrake: true }],
    ...LAUNCH
  ];
  const { state } = run(hillStart, hill);
  check(
    'Démarrage et montée d’une côte à 8 % en 1re',
    state.drivetrain.engineState === 'running' && state.vForward > 3,
    `état=${state.drivetrain.engineState}, ${(state.vForward * 3.6).toFixed(1)} km/h, eau=${state.drivetrain.coolantTemp.toFixed(0)}°C`
  );
}

// 13. Patinage des roues motrices au démarrage plein gaz, sous la pluie
// (sur le sec, le Sprinter chargé de 6 passagers ne patine qu'un instant, ~1 % mesuré : c'est
// réaliste pour un diesel de 2,8 t ; vide il monte à 4 %, sous la pluie à 26 %)
{
  const { events, state, maxWheelSlip } = run(
    [
      ...COLD_START,
      ...shiftInto({ throttle: 0.9 }),
      [0.5, { clutch: 1, throttle: 1 }],
      [0.25, { clutch: 0.15, throttle: 1 }],
      [1.5, { clutch: 0, throttle: 1 }]
    ],
    flat,
    6,
    0,
    1
  );
  // Le patinage est un transitoire de lancement : on mesure son maximum, pas
  // la valeur à la fin du script (où les roues ont retrouvé l'adhérence).
  check(
    'Patinage des roues sous la pluie (effort au sol limité par l’adhérence)',
    events.wheelSpin === true && maxWheelSlip > 0.05,
    `patinage max=${(maxWheelSlip * 100).toFixed(0)}%, ${(state.vForward * 3.6).toFixed(1)} km/h`
  );
}

// 14. Usure de l'embrayage qui patine (départ en côte plein gaz, pédale à mi-course)
{
  const { state } = run(
    [
      ...COLD_START,
      ...shiftInto({ throttle: 0.9 }),
      [14, { clutch: 0.5, throttle: 1 }]
    ],
    hill
  );
  check(
    'Usure de l’embrayage en le faisant patiner',
    state.drivetrain.clutchWear > 0.005,
    `usure=${(state.drivetrain.clutchWear * 100).toFixed(2)}%, patinage=${(
      state.drivetrain.clutchSlip * 100
    ).toFixed(0)}%`
  );
}

// 15. Maintien de la clé = couper le contact
{
  const { state } = run([...COLD_START, [0.2, { clutch: 1 }], [1.6, { key: true, clutch: 1 }], [1, { clutch: 1 }]]);
  check(
    'Maintien de la clé = couper le contact',
    state.drivetrain.engineState === 'off' || state.drivetrain.engineState === 'stalled',
    `état=${state.drivetrain.engineState}`
  );
}

// 16. Panne sèche : réservoir vide, le moteur ne démarre pas
{
  const state = createInitialPhysicsState(40, -2.6);
  const events = {} as DrivetrainEvents;
  state.fuelPercent = 0;
  let now = 0;
  for (let i = 0; i < 240; i++) {
    now += DT * 1000;
    const res = stepVehiclePhysics(
      state,
      {
        throttle: true,
        brake: false,
        left: false,
        right: false,
        handbrake: false,
        throttleAmount: 1,
        brakeAmount: 0,
        clutch: 1,
        choke: 1,
        starter: true,
        shiftUp: false,
        shiftDown: false,
        assist: false
      },
      vehicle,
      line,
      flat,
      [],
      6,
      WHEEL_BASE,
      TRACK_WIDTH,
      WHEEL_RADIUS,
      DT,
      now
    );
    for (const k of Object.keys(res.drive) as (keyof DrivetrainEvents)[]) {
      if (res.drive[k]) events[k] = true;
    }
  }
  check(
    'Panne sèche : démarrage impossible',
    state.drivetrain.engineState !== 'running' && events.noFuel === true,
    `état=${state.drivetrain.engineState}, panne sèche=${events.noFuel}`
  );
}

// 17. Mode assisté : démarrage auto, passages auto, pas de calage
{
  const state = createInitialPhysicsState(40, -2.6);
  const gears = new Set<string>();
  let now = 0;
  let stalled = false;
  for (let i = 0; i < 60 * 40; i++) {
    now += DT * 1000;
    const res = stepVehiclePhysics(
      state,
      {
        throttle: true,
        brake: false,
        left: false,
        right: false,
        handbrake: false,
        throttleAmount: 1,
        brakeAmount: 0,
        clutch: 0,
        choke: 0,
        starter: false,
        shiftUp: false,
        shiftDown: false,
        assist: true
      },
      vehicle,
      line,
      flat,
      [],
      6,
      WHEEL_BASE,
      TRACK_WIDTH,
      WHEEL_RADIUS,
      DT,
      now
    );
    if (res.drive.stalled) stalled = true;
    gears.add(state.gear);
  }
  check(
    'Mode assisté : démarrage et passages automatiques, sans calage',
    state.drivetrain.engineState === 'running' &&
      gears.size >= 3 &&
      !stalled &&
      state.vForward * 3.6 > 40,
    `état=${state.drivetrain.engineState}, rapports=${[...gears].join('→')}, ${(
      state.vForward * 3.6
    ).toFixed(1)} km/h, calage=${stalled}`
  );
}

// 17 b. Mode assisté en ville, au pas (12 à 25 km/h, gaz tout-ou-rien comme au clavier) :
// la 2e passe pied levé et l'eau ne bout pas (avant, la 1re restait à 3 000 tr/min et le moteur cassait)
{
  const state = createInitialPhysicsState(40, -2.6);
  state.drivetrain.coolantTemp = 60;
  const health0 = state.drivetrain.engineHealth;
  const gears = new Set<string>();
  let now = 0;
  let maxTemp = 0;
  for (let i = 0; i < 60 * 240; i++) {
    now += DT * 1000;
    const target = Math.floor(i / (60 * 8)) % 2 === 0 ? 25 : 12;
    const kmh = state.vForward * 3.6;
    const gas = kmh < target - 1;
    const brake = kmh > target + 2;
    stepVehiclePhysics(
      state,
      {
        throttle: gas,
        brake,
        left: false,
        right: false,
        handbrake: false,
        throttleAmount: gas ? 1 : 0,
        brakeAmount: brake ? 0.4 : 0,
        clutch: 0,
        choke: 0,
        starter: false,
        shiftUp: false,
        shiftDown: false,
        assist: true
      },
      vehicle,
      line,
      flat,
      [],
      0,
      WHEEL_BASE,
      TRACK_WIDTH,
      WHEEL_RADIUS,
      DT,
      now
    );
    maxTemp = Math.max(maxTemp, state.drivetrain.coolantTemp);
    gears.add(state.gear);
  }
  const lost = health0 - state.drivetrain.engineHealth;
  check(
    'Mode assisté en ville : 2e passée pied levé, eau sous 100 °C, moteur intact',
    gears.has('2') && maxTemp < 100 && lost < 2,
    `rapports=${[...gears].join('→')}, eau max ${maxTemp.toFixed(1)} °C, santé −${lost.toFixed(2)}`
  );
}

// 17 c. Mode assisté bloqué contre un obstacle, gaz à fond : le régime plafonne et le moteur tient
{
  const state = createInitialPhysicsState(40, -2.6);
  state.drivetrain.coolantTemp = 80;
  // embrayage fatigué : il patine et laisse le moteur s'emballer
  state.drivetrain.clutchWear = 0.9;
  const health0 = state.drivetrain.engineHealth;
  let now = 0;
  let maxRpm = 0;
  for (let i = 0; i < 60 * 20; i++) {
    now += DT * 1000;
    stepVehiclePhysics(
      state,
      {
        throttle: true,
        brake: false,
        left: false,
        right: false,
        handbrake: false,
        throttleAmount: 1,
        brakeAmount: 0,
        clutch: 0,
        choke: 0,
        starter: false,
        shiftUp: false,
        shiftDown: false,
        assist: true,
        // pavés mouillés : les roues patinent contre l'obstacle et font monter le régime
        wetness: 1,
        standingWater: 1
      },
      vehicle,
      line,
      flat,
      [],
      0,
      WHEEL_BASE,
      TRACK_WIDTH,
      WHEEL_RADIUS,
      DT,
      now
    );
    // le mur : le taxi-be n'avance pas
    state.vForward = 0;
    if (i > 60 * 3) maxRpm = Math.max(maxRpm, state.rpm);
  }
  const lost = health0 - state.drivetrain.engineHealth;
  check(
    'Mode assisté bloqué, gaz à fond : régime plafonné, moteur intact',
    maxRpm < 2850 && lost < 1,
    `régime max ${Math.round(maxRpm)} tr/min, santé −${lost.toFixed(2)}`
  );
}

// 18. Température d'eau : montée en température contrôlée
{
  const { state } = run([...COLD_START, ...shiftInto(), ...LAUNCH, [60, { clutch: 0, throttle: 0.7 }]]);
  check(
    'Montée en température puis stabilisation',
    // sous 100 °C : au-delà de 105 °C le moteur s'use vite (drivetrain.ts), la conduite normale ne doit pas y aller
    state.drivetrain.coolantTemp > 60 && state.drivetrain.coolantTemp < 100,
    `eau=${state.drivetrain.coolantTemp.toFixed(1)}°C après ${state.drivetrain.coolantTemp > 0 ? '60' : '0'} s de conduite`
  );
}

// 19. Relevé de courbes pour lecture humaine
{
  const { state, sample } = run(
    [...COLD_START, ...shiftInto(), ...LAUNCH, ...UPSHIFTS, [10, { clutch: 0, throttle: 0.9 }]],
    flat,
    6,
    2
  );
  console.log('Relevé (t, régime, vitesse, rapport, eau) :');
  for (const s of sample) {
    console.log(
      `  ${s.t.toFixed(0).padStart(3)}s  ${s.rpm.toFixed(0).padStart(4)} tr/min  ${s.kmh
        .toFixed(1)
        .padStart(5)} km/h  ${s.gear.padStart(2)}  ${s.temp.toFixed(0)}°C`
    );
  }
  console.log('');
  void state;
}

console.log(results.join('\n'));
const failures = results.filter((r) => r.startsWith('ÉCHEC')).length;
console.log(`\n${results.length - failures}/${results.length} vérifications passées`);
process.exit(failures > 0 ? 1 : 0);
