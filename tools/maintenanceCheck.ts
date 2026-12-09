/**
 * tools/maintenanceCheck.ts — Banc de l'entretien du moteur (src/engine/maintenance.ts) et de
 * ses effets sur la chaîne cinématique (src/engine/drivetrain.ts : `fx`).
 *
 *   npx esbuild tools/maintenanceCheck.ts --bundle --platform=node --outfile=maintenanceCheck.cjs && node maintenanceCheck.cjs
 */
import {
  buyPart,
  effectsOf,
  installPart,
  newMaintenance,
  PART_IDS,
  PARTS,
  partRows,
  removePart,
  spareCount,
  startedEvent,
  tickWear,
  warningsOf,
  WARN,
  type Maintenance,
  type PartId,
  type WearCtx
} from '../src/engine/maintenance';
import { createDrivetrainState, neutralFx, stepDrivetrain, type DrivetrainSpec, type DrivetrainState } from '../src/engine/drivetrain';

let ok = 0;
let total = 0;
const check = (name: string, pass: boolean, detail = '') => {
  total++;
  if (pass) ok++;
  console.log(`${pass ? 'OK   ' : 'ECHEC'} | ${name}${detail ? ` — ${detail}` : ''}`);
};

const spec: DrivetrainSpec = {
  idleRpm: 800,
  stallRpm: 450,
  redlineRpm: 3900,
  limiterRpm: 4150,
  peakTorqueNm: 240,
  engineInertia: 0.28,
  clutchCapacityNm: 420,
  drivelineEfficiency: 0.9,
  gearRatios: [4.1, 2.4, 1.5, 1.0, 0.8],
  reverseRatio: 4.0,
  finalDrive: 4.1,
  wheelRadius: 0.4,
  massKg: 2600,
  starterRpm: 260,
  tankLiters: 70
};

const cold = { engineOn: false, coolantTemp: 28 };
const fresh = (): Maintenance => {
  const m = newMaintenance();
  for (const id of PART_IDS) m.parts[id].cond = 100;
  return m;
};
const noClutchWear = (over: Partial<WearCtx> = {}): WearCtx => ({
  dt: 1, engineOn: true, rpmNorm: 0.3, coolantTemp: 85, dusty: false, charge: 100, clutchWear: 0, ...over
});

/** Lance le moteur (clé maintenue au point mort) puis le laisse tourner `secs` secondes au ralenti. */
function startAndIdle(st: DrivetrainState, secs: number, dt = 0.02): { started: boolean; crankSec: number } {
  let crank = 0;
  let started = false;
  const inputs = { throttle: 0, clutch: 1, choke: 0.8, key: true };
  for (let t = 0; t < 8 && !started; t += dt) {
    const r = stepDrivetrain(st, spec, inputs, 0, 8000, true, 0, dt);
    if (r.events.cranking) crank += dt;
    if (r.events.started) started = true;
  }
  inputs.key = false;
  inputs.choke = 0.5; // moteur froid : on garde un peu de starter pour qu'il tienne le ralenti
  // gaz à zéro : c'est le régulateur de ralenti qui tient le moteur
  for (let t = 0; t < secs; t += dt) stepDrivetrain(st, spec, { ...inputs, throttle: 0 }, 0, 8000, true, 0, dt);
  return { started, crankSec: crank };
}

// --- neuf = neutre ---
{
  const fx = effectsOf(fresh(), { charge: 100 });
  const n = neutralFx();
  check('Pièces neuves : couple 100 %, démarrage immédiat', fx.powerMult > 0.999 && fx.crankStrength > 0.999 && fx.startDelay < 1e-9, `couple ×${fx.powerMult.toFixed(2)}`);
  check('Pièces neuves : refroidissement et embrayage intacts', fx.coolMult > 0.999 && fx.clutchMult === 1 && !fx.noRun && !fx.starve);
  check('État neutre sans `fx` : même comportement qu’avant', n.powerMult === 1 && n.chargePerSec === 0 && n.drainPerSec === 0);
}

// --- le taxi-be d'occasion démarre ---
{
  const m = newMaintenance();
  const st = createDrivetrainState();
  st.fx = effectsOf(m, { charge: st.battery });
  const r = startAndIdle(st, 2);
  check('Le taxi-be d’occasion démarre', r.started && st.engineState === 'running', `lancement ${r.crankSec.toFixed(2)} s, couple ×${st.fx.powerMult.toFixed(2)}`);
  check('Aucune alerte au départ', warningsOf(m).length === 0, warningsOf(m).join(' ; '));
}

// --- effets d'une pièce usée ---
{
  const m = fresh();
  m.parts.airFilter.cond = 0;
  const a = effectsOf(m).powerMult;
  m.parts.injectors.cond = 0;
  const b = effectsOf(m).powerMult;
  check('Filtre à air bouché : moins de couple', a < 0.8 && a > 0.7, `×${a.toFixed(2)}`);
  check('Injecteurs morts en plus : encore moins', b < a && b > 0.4, `×${b.toFixed(2)}, démarrage +${effectsOf(m).startDelay.toFixed(1)} s`);
  const m2 = fresh();
  m2.parts.fuelFilter.cond = 2;
  check('Filtre à gazole colmaté : le moteur s’étouffe', effectsOf(m2).starve && effectsOf(m2).powerMult < 0.85);
}

// --- démarrage selon batterie et démarreur ---
{
  const mk = (battery: number, starter: number) => {
    const m = fresh();
    m.parts.battery.cond = battery;
    m.parts.starter.cond = starter;
    const st = createDrivetrainState();
    st.fx = effectsOf(m, { charge: st.battery });
    return { st, ...startAndIdle(st, 0.2) };
  };
  const good = mk(100, 100);
  const weak = mk(45, 40);
  const dead = mk(15, 100);
  check('Batterie et démarreur à 45 % : démarre, mais plus lentement', weak.started && weak.crankSec > good.crankSec, `${good.crankSec.toFixed(2)} s → ${weak.crankSec.toFixed(2)} s`);
  check('Batterie à 15 % : le moteur ne se lance plus', !dead.started && dead.st.engineState !== 'running', `état=${dead.st.engineState}`);
  const m = fresh();
  removePart(m, 'starter', cold);
  const st = createDrivetrainState();
  st.fx = effectsOf(m, { charge: 100 });
  check('Démarreur démonté : impossible de lancer', !startAndIdle(st, 0.2).started && st.fx.crankStrength === 0);
}

// --- pièces vitales absentes ---
{
  const m = fresh();
  removePart(m, 'injectors', cold);
  const st = createDrivetrainState();
  st.fx = effectsOf(m, { charge: 100 });
  const r = startAndIdle(st, 0.2);
  check('Injecteurs démontés : le moteur lance mais ne démarre pas', !r.started && st.fx.noRun, `état=${st.engineState}`);

  const m2 = fresh();
  const st2 = createDrivetrainState();
  st2.fx = effectsOf(m2, { charge: 100 });
  startAndIdle(st2, 1);
  const wasRunning = st2.engineState === 'running';
  removePart(m2, 'fuelFilter', { engineOn: true, coolantTemp: 80 });
  const stillThere = m2.parts.fuelFilter.installed;
  st2.fx = { ...st2.fx, noRun: true };
  for (let t = 0; t < 0.5; t += 0.02) stepDrivetrain(st2, spec, { throttle: 0, clutch: 1, choke: 0, key: false }, 0, 8000, true, 0, 0.02);
  check('Pièce vitale arrachée moteur tournant : refus de démonter', wasRunning && stillThere);
  check('… et un moteur sans carburant propre cale', st2.engineState === 'stalled');
}

// --- batterie, alternateur, courroie ---
{
  const run = (mutate: (m: Maintenance) => void, secs: number, lights = 0) => {
    const m = fresh();
    mutate(m);
    const st = createDrivetrainState();
    st.fx = effectsOf(m, { charge: st.battery, lights });
    startAndIdle(st, 0);
    st.battery = 60;
    for (let t = 0; t < secs; t += 0.1) {
      st.fx = effectsOf(m, { charge: st.battery, lights });
      stepDrivetrain(st, spec, { throttle: 0.5, clutch: 1, choke: 0, key: false }, 0, 8000, true, 0, 0.1);
      st.rpm = Math.max(st.rpm, 2200); // régime de croisière : on isole la charge
    }
    return st.battery;
  };
  const withAlt = run(() => {}, 120);
  const noAlt = run((m) => removePart(m, 'alternator', cold), 120);
  const noBelt = run((m) => removePart(m, 'belt', cold), 120);
  check('Alternateur sain : la batterie se recharge en roulant', withAlt > 60, `60 → ${withAlt.toFixed(1)} %`);
  check('Sans alternateur : la batterie se vide', noAlt < 60 - 4, `60 → ${noAlt.toFixed(1)} %`);
  check('Sans courroie : pareil (plus de charge)', noBelt < 60 - 4, `60 → ${noBelt.toFixed(1)} %`);
  const lights = run(() => {}, 120, 2);
  check('Les grands phares entament la charge', lights < withAlt, `${withAlt.toFixed(1)} → ${lights.toFixed(1)} %`);
}

// --- refroidissement et santé moteur ---
{
  const heat = (mutate: (m: Maintenance) => void) => {
    const m = fresh();
    mutate(m);
    const st = createDrivetrainState();
    st.fx = effectsOf(m, { charge: 100 });
    startAndIdle(st, 0);
    st.coolantTemp = 60;
    st.gearIndex = 3;
    // 3e rapport embrayé, roues entraînées à ~2 500 tr/min : charge constante, pas de surrégime
    for (let t = 0; t < 180; t += 0.1) {
      stepDrivetrain(st, spec, { throttle: 0.5, clutch: 0, choke: 0, key: false }, 42, 8000, true, 0.4, 0.1);
    }
    return { temp: st.coolantTemp, health: st.engineHealth, state: st.engineState, rpm: Math.round(st.rpm) };
  };
  const base = heat(() => {});
  const noRad = heat((m) => removePart(m, 'radiator', cold));
  const noBelt = heat((m) => removePart(m, 'belt', cold));
  const noOil = heat((m) => removePart(m, 'oil', cold));
  check('Le moteur de référence tourne et garde sa santé', base.state === 'running' && base.health > 95, `${base.state}, ${base.rpm} tr/min, ${base.health.toFixed(0)} %`);
  check('Sans radiateur, le moteur chauffe nettement plus', noRad.temp > base.temp + 10, `${base.temp.toFixed(0)} → ${noRad.temp.toFixed(0)} °C`);
  check('Sans courroie (pompe à eau), il chauffe aussi', noBelt.temp > base.temp + 5, `${base.temp.toFixed(0)} → ${noBelt.temp.toFixed(0)} °C`);
  check('Sans huile, la santé du moteur s’effondre', noOil.health < base.health - 30, `${base.health.toFixed(0)} → ${noOil.health.toFixed(0)} %`);
}

// --- embrayage ---
{
  const m = fresh();
  removePart(m, 'clutch', cold);
  check('Embrayage démonté : plus aucun couple transmis', effectsOf(m).clutchMult === 0);
  const worn = newMaintenance();
  tickWear(worn, noClutchWear({ clutchWear: 0.4 }));
  check('Condition d’embrayage = 100 % − usure simulée', Math.round(worn.parts.clutch.cond) === 60, `${worn.parts.clutch.cond.toFixed(0)} %`);
}

// --- usure dans le temps ---
{
  const m = newMaintenance();
  const msgs: string[] = [];
  let tFirst = -1;
  for (let t = 0; t < 7200; t++) {
    const r = tickWear(m, noClutchWear());
    if (r.length && tFirst < 0) tFirst = t;
    msgs.push(...r);
  }
  check('Une première alerte arrive avant 15 min de conduite', tFirst > 60 && tFirst < 900, `à ${(tFirst / 60).toFixed(1)} min`);
  check('Le filtre à air tombe sous 25 % avant l’heure', m.parts.airFilter.cond < WARN.low, `${m.parts.airFilter.cond.toFixed(0)} %`);
  check('Chaque seuil n’est annoncé qu’une fois', new Set(msgs).size === msgs.length, `${msgs.length} alertes`);
  check('La courroie finit par casser (avec message)', !m.parts.belt.installed && msgs.some((s) => s.includes('courroie')), `${msgs.length} alertes`);
  const dust = newMaintenance();
  const clean = newMaintenance();
  for (let t = 0; t < 600; t++) {
    tickWear(dust, noClutchWear({ dusty: true }));
    tickWear(clean, noClutchWear());
  }
  check('La piste de terre use le filtre à air plus vite', dust.parts.airFilter.cond < clean.parts.airFilter.cond - 5, `${clean.parts.airFilter.cond.toFixed(0)} → ${dust.parts.airFilter.cond.toFixed(0)} %`);
  const idle = newMaintenance();
  for (let t = 0; t < 600; t++) tickWear(idle, noClutchWear({ engineOn: false }));
  check('Moteur arrêté : les filtres et l’huile ne s’usent pas', idle.parts.airFilter.cond === 38 && idle.parts.oil.cond === 52);
  const st = newMaintenance();
  const c0 = st.parts.starter.cond;
  startedEvent(st, true);
  check('Un démarrage à froid use le démarreur', st.parts.starter.cond < c0 - 1);
}

// --- démonter, ranger, monter, acheter ---
{
  const m = newMaintenance();
  const before = m.parts.battery.cond;
  const rm = removePart(m, 'battery', cold, 55);
  check('Démonter : la pièce part en poche avec sa condition', rm.ok && !m.parts.battery.installed && spareCount(m, 'battery') === 1 && m.stock.battery[0].cond === before, rm.message);
  check('Une pièce absente est signalée', warningsOf(m).some((s) => s.includes('batterie')));
  const again = removePart(m, 'battery', cold);
  check('Démonter deux fois : refusé', !again.ok);
  const refuseRunning = removePart(newMaintenance(), 'alternator', { engineOn: true, coolantTemp: 90 });
  check('Moteur en marche : démontage refusé', !refuseRunning.ok);
  const hot = removePart(newMaintenance(), 'radiator', { engineOn: false, coolantTemp: 95 });
  check('Radiateur brûlant : démontage refusé', !hot.ok);

  const broke = newMaintenance();
  broke.parts.belt.cond = 3;
  const junk = removePart(broke, 'belt', cold);
  check('Pièce irrécupérable : jetée, pas de poche', junk.ok && spareCount(broke, 'belt') === 0);

  const inst = installPart(m, 'battery', cold);
  check('Remonter la batterie : état et charge retrouvés', inst.ok && m.parts.battery.installed && inst.batteryCharge === 55 && Math.round(m.parts.battery.cond) === before, inst.message);
  check('Poche vide : montage refusé', !installPart(m, 'battery', cold).ok);

  const money0 = 100000;
  const bought = buyPart(m, 'belt', money0);
  check('Acheter une courroie : débit et poche', bought.money === money0 - PARTS.belt.price && spareCount(m, 'belt') === 1);
  removePart(m, 'belt', cold);
  const swap = installPart(m, 'belt', cold);
  check('Changer la courroie : la neuve (100 %) est montée en premier', swap.ok && m.parts.belt.cond === 100, `reste ${spareCount(m, 'belt')} en poche`);
  check('Trop cher : achat refusé, argent intact', buyPart(m, 'clutch', 100).money === 100);

  const c = newMaintenance();
  buyPart(c, 'clutch', 999999);
  removePart(c, 'clutch', cold);
  const ic = installPart(c, 'clutch', cold);
  check('Embrayage neuf : usure remise à zéro', ic.ok && ic.clutchWear === 0);
}

// --- catalogue ---
{
  const rows = partRows(newMaintenance());
  check('Dix pièces au catalogue, toutes nommées et chiffrées', PART_IDS.length === 10 && PART_IDS.every((id: PartId) => PARTS[id].label.length > 3 && PARTS[id].price > 0 && PARTS[id].workSec > 0));
  check('La liste du HUD compte autant de lignes', rows.length === 10 && rows.every((r) => r.installed));
}

console.log(`\n${ok}/${total} vérifications passées`);
process.exit(ok === total ? 0 : 1);
