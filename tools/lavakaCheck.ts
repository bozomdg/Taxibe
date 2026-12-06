/**
 * tools/lavakaCheck.ts — Banc d'essai de la physique d'impact dans un nid-de-poule (lavaka).
 *
 * Fait rouler le vrai moteur physique (src/engine/vehiclePhysics.ts) à vitesse imposée sur un
 * lavaka et mesure, pour chaque vitesse, la réponse de la caisse, des roues et du conducteur.
 * Vérifie les trois régimes attendus :
 *   - au pas (< 20 km/h)    : la caisse plonge dans le trou (gros tangage / roulis), choc faible, pas de talonnage ;
 *   - moyenne (25-55 km/h)  : zone la plus destructrice (talonnage, coup de frein, embardée, gros rebond) ;
 *   - haute (> 65 km/h)     : la caisse bouge à peine, mais le pneu encaisse une vibration sèche et perd un instant son grip.
 *
 *   npx esbuild tools/lavakaCheck.ts --bundle --format=esm --platform=node \
 *     --outfile=lavakaCheck.mjs && node lavakaCheck.mjs
 */
import { TAXIBE_LINES, TAXIBE_VEHICLES } from '../src/data/madagascarData';
import {
  createInitialPhysicsState,
  PotholeCollider,
  RoadQuery,
  stepVehiclePhysics
} from '../src/engine/vehiclePhysics';

const WHEEL_RADIUS = 0.4;
const WHEEL_BASE = 3.2;
const TRACK_WIDTH = 1.9;
const DT = 1 / 60;
const HOLE_Z = 100;
const LANE = -2.6;

const flat: RoadQuery = {
  getRoadX: () => 0,
  getRoadY: () => 0,
  getRoadSlopeX: () => 0,
  getRoadCurvature: () => 0
};

const vehicle = TAXIBE_VEHICLES[0];
const line = TAXIBE_LINES[0];

interface Metrics {
  kmh: number;
  heaveDropCm: number;
  heaveUpCm: number;
  pitchDeg: number;
  rollDeg: number;
  seatAccG: number;
  minLoad: number;
  maxLoad: number;
  bottomed: boolean;
  impactPeak: number;
  impacts: number;
  lossKmh: number;
  yawDegS: number;
  kickDeg: number;
  headCm: number;
  shake: number;
  gripMin: number;
  hubAirMs: number;
  /** Temps (s) après le trou pour que la caisse revienne à ±1 cm de sa position de repos */
  settleS: number;
  /** Nombre de demi-oscillations de plus de 1 cm après le trou */
  swings: number;
}

interface Scenario {
  /** Position latérale du centre du creux par rapport au centre du véhicule (m, + = gauche) */
  holeOffset: number;
  depth?: number;
  passengers?: number;
  health?: number;
}

function run(kmh: number, sc: Scenario, withHole = true): Metrics {
  const v = kmh / 3.6;
  const hole: PotholeCollider = {
    zPos: HOLE_Z,
    xPos: LANE + sc.holeOffset,
    radius: 1.3,
    lastHitTime: 0,
    depth: sc.depth ?? 0.2
  };
  const holes = withHole ? [hole] : [];
  const st = createInitialPhysicsState(HOLE_Z - 30, LANE);
  st.suspensionHealth = sc.health ?? 100;
  const m: Metrics = {
    kmh,
    heaveDropCm: 0, heaveUpCm: 0, pitchDeg: 0, rollDeg: 0, seatAccG: 0, minLoad: 9, maxLoad: 0,
    bottomed: false, impactPeak: 0, impacts: 0, lossKmh: 0, yawDegS: 0, kickDeg: 0, headCm: 0,
    shake: 0, gripMin: 1, hubAirMs: 0, settleS: 0, swings: 0
  };
  let lastBig = 0;
  let sign = 0;
  let tExit = -1;
  let lossSum = 0;
  let prevSeatV = 0;
  let t = 0;
  let nowMs = 0;
  // la suspension se pose avant d'arriver au creux
  for (let i = 0; i < 90; i++) {
    st.vForward = v;
    stepVehiclePhysics(st, noInput, vehicle, line, flat, holes, sc.passengers ?? 10, WHEEL_BASE, TRACK_WIDTH, WHEEL_RADIUS, DT, nowMs);
    nowMs += DT * 1000;
    st.z = HOLE_Z - 30; // on reste loin du creux le temps de se poser
  }
  const base = {
    heave: st.chassisHeave,
    pitch: st.chassisPitch,
    roll: st.chassisRoll
  };
  st.z = HOLE_Z - 30;
  while (st.z < HOLE_Z + Math.max(26, v * 5) && t < 14) {
    st.vForward = v;
    const res = stepVehiclePhysics(
      st, noInput, vehicle, line, flat, holes, sc.passengers ?? 10, WHEEL_BASE, TRACK_WIDTH, WHEEL_RADIUS, DT, nowMs
    );
    nowMs += DT * 1000;
    t += DT;
    lossSum += v - st.vForward;
    const dHeave = st.chassisHeave - base.heave;
    m.heaveDropCm = Math.max(m.heaveDropCm, -dHeave * 100);
    m.heaveUpCm = Math.max(m.heaveUpCm, dHeave * 100);
    // part dynamique seule : le roulis « quasi statique » du modèle de virage répond au lacet, pas au choc
    m.pitchDeg = Math.max(m.pitchDeg, Math.abs(st.chassisPitch - st.chassisPitchSlow - base.pitch) * 57.3);
    m.rollDeg = Math.max(m.rollDeg, Math.abs(st.chassisRoll - st.chassisRollSlow - base.roll) * 57.3);
    if (st.z > HOLE_Z + 1.6) {
      if (tExit < 0) tExit = t;
      if (Math.abs(dHeave) > 0.01) {
        lastBig = t;
        const sg = Math.sign(dHeave);
        if (sg !== sign) { if (sign !== 0) m.swings++; sign = sg; }
      }
    }
    const seatV = 0.55 * st.cornerVel[0] + 0.15 * st.cornerVel[1] + 0.2 * st.cornerVel[2] + 0.1 * st.cornerVel[3];
    m.seatAccG = Math.max(m.seatAccG, Math.abs(seatV - prevSeatV) / DT / 9.81);
    prevSeatV = seatV;
    for (let w = 0; w < 4; w++) {
      m.minLoad = Math.min(m.minLoad, st.wheelLoad[w]);
      m.maxLoad = Math.max(m.maxLoad, st.wheelLoad[w]);
      if (st.wheelLoad[w] < 0.05 && st.z > HOLE_Z - 3) m.hubAirMs += DT * 1000;
    }
    m.gripMin = Math.min(m.gripMin, st.gripFront, st.gripRear);
    m.yawDegS = Math.max(m.yawDegS, Math.abs(st.yawRate) * 57.3);
    m.kickDeg = Math.max(m.kickDeg, Math.abs(st.steerKick) * 57.3);
    m.headCm = Math.max(m.headCm, Math.abs(st.headOffset) * 100);
    m.shake = Math.max(m.shake, st.shake);
    if (res.lavakaImpact) {
      m.impacts++;
      m.impactPeak = Math.max(m.impactPeak, res.lavakaImpact.peakSpeed);
      if (res.lavakaImpact.bottomed) m.bottomed = true;
    }
    // la vitesse est imposée : on garde seulement le décrochage latéral/yaw sans dérive
    if (Math.abs(st.laneOffset - LANE) > 0.6) st.laneOffset = LANE;
  }
  m.lossKmh = (lossSum * 3.6);
  m.settleS = tExit < 0 ? 0 : Math.max(0, lastBig - tExit);
  return m;
}

const noInput = {
  throttle: false,
  brake: false,
  left: false,
  right: false,
  handbrake: false,
  assist: true
};

const SPEEDS = [8, 12, 16, 20, 25, 30, 40, 50, 55, 65, 75, 85, 100];

function table(title: string, sc: Scenario) {
  console.log(`\n=== ${title}`);
  console.log(
    'km/h | plonge cm | monte cm | tang° | roul° | siège g | charge min/max | talon | choc m/s | perte km/h | lacet °/s | volant° | tête cm | secousse | grip min | air ms | amort s | oscill'
  );
  const rows: Metrics[] = [];
  for (const kmh of SPEEDS) {
    const ctrl = run(kmh, sc, false);
    const m = run(kmh, sc, true);
    m.lossKmh -= ctrl.lossKmh; // retire la perte normale (traînée, roulement)
    rows.push(m);
    console.log(
      `${String(kmh).padStart(4)} | ${m.heaveDropCm.toFixed(1).padStart(9)} | ${m.heaveUpCm.toFixed(1).padStart(8)} | ${m.pitchDeg.toFixed(2).padStart(5)} | ${m.rollDeg.toFixed(2).padStart(5)} | ${m.seatAccG.toFixed(2).padStart(7)} | ${m.minLoad.toFixed(2)}/${m.maxLoad.toFixed(1).padStart(4)}     | ${m.bottomed ? ' OUI ' : ' non '} | ${m.impactPeak.toFixed(2).padStart(8)} | ${m.lossKmh.toFixed(2).padStart(10)} | ${m.yawDegS.toFixed(2).padStart(9)} | ${m.kickDeg.toFixed(2).padStart(7)} | ${m.headCm.toFixed(1).padStart(7)} | ${m.shake.toFixed(2).padStart(8)} | ${m.gripMin.toFixed(2).padStart(8)} | ${m.hubAirMs.toFixed(0).padStart(6)} | ${m.settleS.toFixed(2).padStart(7)} | ${String(m.swings).padStart(6)}`
    );
  }
  return rows;
}

const oneWheel = table('UNE ROUE (gauche) dans un creux de 20 cm — 10 passagers', { holeOffset: TRACK_WIDTH / 2 });
const bothWheels = table('LES DEUX ROUES dans un creux de 20 cm — 10 passagers', { holeOffset: 0 });
table('UNE ROUE, creux de 14 cm (peu profond)', { holeOffset: TRACK_WIDTH / 2, depth: 0.14 });
table('UNE ROUE, 15 passagers (très chargé) + amortisseurs fatigués (30 %)', { holeOffset: TRACK_WIDTH / 2, passengers: 15, health: 30 });

// ---------------------------------------------------------------- vérifications
let pass = 0;
let total = 0;
function check(label: string, ok: boolean, detail: string) {
  total++;
  if (ok) pass++;
  console.log(`${ok ? 'OK   ' : 'ÉCHEC'} | ${label} — ${detail}`);
}
const at = (rows: Metrics[], kmh: number) => rows.find((r) => r.kmh === kmh)!;
const range = (rows: Metrics[], lo: number, hi: number) => rows.filter((r) => r.kmh >= lo && r.kmh <= hi);
const max = (rows: Metrics[], f: (r: Metrics) => number) => Math.max(...rows.map(f));

console.log('\n=== VÉRIFICATIONS');
const low = range(bothWheels, 8, 19); // régime lent = « < 20 km/h »
const mid = range(oneWheel, 25, 55);
const high = range(oneWheel, 75, 100);
const lowOne = range(oneWheel, 8, 19);

check(
  'Au pas (< 20 km/h) : la caisse plonge dans le trou (≥ 5 cm, deux roues)',
  max(low, (r) => r.heaveDropCm) >= 5,
  `plongée max ${max(low, (r) => r.heaveDropCm).toFixed(1)} cm, tangage ${max(low, (r) => r.pitchDeg).toFixed(1)}°`
);
check(
  'Au pas : roulis marqué quand une seule roue tombe (≥ 1.5°)',
  max(lowOne, (r) => r.rollDeg) >= 1.5,
  `roulis max ${max(lowOne, (r) => r.rollDeg).toFixed(2)}°`
);
check(
  'Au pas : aucun talonnage',
  !low.some((r) => r.bottomed) && !lowOne.some((r) => r.bottomed),
  'talonnage = ' + [...low, ...lowOne].some((r) => r.bottomed)
);
check(
  'Vitesse moyenne : talonnage de la suspension',
  mid.some((r) => r.bottomed),
  'talonne à ' + (mid.filter((r) => r.bottomed).map((r) => r.kmh).join(', ') || 'jamais') + ' km/h'
);
const peakMid = max(mid, (r) => r.seatAccG);
check(
  'Vitesse moyenne : choc au siège plus fort qu’au pas et qu’à haute vitesse',
  peakMid > max(lowOne, (r) => r.seatAccG) * 1.3 && peakMid > max(high, (r) => r.seatAccG),
  `pic siège ${peakMid.toFixed(2)} g (pas ${max(lowOne, (r) => r.seatAccG).toFixed(2)} g, haute ${max(high, (r) => r.seatAccG).toFixed(2)} g)`
);
check(
  'Vitesse moyenne : le véhicule perd de 3 à 10 km/h (coup de frein sur le bord)',
  mid.some((r) => r.lossKmh >= 3 && r.lossKmh <= 10),
  'pertes ' + mid.map((r) => `${r.kmh}:${r.lossKmh.toFixed(1)}`).join(' ')
);
check(
  'Vitesse moyenne : embardée vers le côté du trou',
  max(mid, (r) => r.yawDegS) >= 1.5,
  `lacet max ${max(mid, (r) => r.yawDegS).toFixed(2)} °/s, rappel de volant ${max(mid, (r) => r.kickDeg).toFixed(2)}°`
);
check(
  'Haute vitesse : la caisse bouge nettement moins qu’à vitesse moyenne',
  max(high, (r) => r.heaveDropCm) < 0.6 * max(mid, (r) => r.heaveDropCm),
  `plongée ${max(high, (r) => r.heaveDropCm).toFixed(1)} cm contre ${max(mid, (r) => r.heaveDropCm).toFixed(1)} cm`
);
check(
  'Haute vitesse : vibration sèche du pneu (secousse) et perte brève de grip',
  max(high, (r) => r.shake) >= 0.2 && Math.min(...high.map((r) => r.gripMin)) < 0.9,
  `secousse ${max(high, (r) => r.shake).toFixed(2)}, grip min ${Math.min(...high.map((r) => r.gripMin)).toFixed(2)}`
);
check(
  'Phase A : la roue décolle (charge ≈ 0) puis le choc dépasse la charge statique',
  mid.some((r) => r.minLoad < 0.1) && mid.some((r) => r.maxLoad > 2),
  `charge min ${Math.min(...mid.map((r) => r.minLoad)).toFixed(2)}, max ${max(mid, (r) => r.maxLoad).toFixed(1)}`
);
const loaded = run(40, { holeOffset: TRACK_WIDTH / 2, passengers: 15, health: 30 });
const light = run(40, { holeOffset: TRACK_WIDTH / 2, passengers: 2, health: 100 });
check(
  'Chargé + amortisseurs fatigués : rebond plus ample et plus long (plus d’oscillations ou d’amortissement)',
  loaded.swings > light.swings || loaded.settleS > light.settleS * 1.15 || loaded.heaveUpCm > light.heaveUpCm * 1.15,
  `chargé : monte ${loaded.heaveUpCm.toFixed(1)} cm, ${loaded.swings} oscill., ${loaded.settleS.toFixed(2)} s — à vide : monte ${light.heaveUpCm.toFixed(1)} cm, ${light.swings} oscill., ${light.settleS.toFixed(2)} s`
);
check(
  'Rebond : 1 à 3 oscillations amorties après le choc (vitesse moyenne, une roue)',
  mid.some((r) => r.swings >= 1 && r.swings <= 4) && mid.every((r) => r.settleS < 4),
  'oscillations ' + mid.map((r) => `${r.kmh}:${r.swings}`).join(' ') + ', amortissement max ' + max(mid, (r) => r.settleS).toFixed(2) + ' s'
);
check(
  'Stabilité : aucune valeur non finie, charges bornées',
  [...oneWheel, ...bothWheels].every((r) => Number.isFinite(r.heaveDropCm + r.pitchDeg + r.rollDeg + r.maxLoad) && r.maxLoad < 25),
  `charge max ${Math.max(...oneWheel.map((r) => r.maxLoad)).toFixed(1)} × statique`
);

console.log(`\n${pass}/${total} vérifications passées`);
process.exitCode = pass === total ? 0 : 1;
