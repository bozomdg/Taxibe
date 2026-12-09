/**
 * tools/survivalCheck.ts — Banc des besoins du chauffeur et du chauffeur à pied
 * (src/engine/survival.ts, src/engine/onFoot.ts).
 *
 *   npx esbuild tools/survivalCheck.ts --bundle --platform=node --outfile=survivalCheck.cjs && node survivalCheck.cjs
 */
import {
  buy,
  consume,
  deathCause,
  FUEL_PRICE_PER_PERCENT,
  GESTURES,
  middleFinger,
  peeStep,
  wetSelf,
  NEEDS_RATES,
  pumpFuel,
  SHOP_ITEMS,
  startingInventory,
  startingNeeds,
  tickNeeds
} from '../src/engine/survival';
import { carHitsWalker, pushOutOfBox, WALK, walkStep, type Walker } from '../src/engine/onFoot';
import type { RoadQuery } from '../src/engine/vehiclePhysics';

let ok = 0;
let total = 0;
const check = (name: string, pass: boolean, detail = '') => {
  total++;
  if (pass) ok++;
  console.log(`${pass ? 'OK   ' : 'ECHEC'} | ${name}${detail ? ` — ${detail}` : ''}`);
};

// --- besoins ---
{
  const n = startingNeeds();
  let t = 0;
  while (!deathCause(n) && t < 3600) {
    tickNeeds(n, 1, { fast: false, walking: false });
    t++;
  }
  const soifMin = (100 - startingNeeds().thirst) / NEEDS_RATES.thirstPerSec / 60;
  check('Sans boire, la soif tue en premier', deathCause(n) === 'soif', `après ${(t / 60).toFixed(1)} min (attendu ≈ ${soifMin.toFixed(1)})`);
  check('La mort arrive entre 10 et 30 min', t > 600 && t < 1800, `${t} s`);
}
{
  const n = startingNeeds();
  n.thirst = 0;
  for (let i = 0; i < 4000 && !deathCause(n); i++) {
    tickNeeds(n, 1, { fast: false, walking: false });
    n.thirst = 0;
  }
  check('Bien hydraté, la faim finit par tuer', deathCause(n) === 'faim');
}
{
  const a = startingNeeds();
  const b = startingNeeds();
  tickNeeds(a, 60, { fast: false, walking: false });
  tickNeeds(b, 60, { fast: false, walking: true });
  check('Marcher donne plus soif', b.thirst > a.thirst, `${a.thirst.toFixed(1)} → ${b.thirst.toFixed(1)}`);
}

// --- achats et consommation ---
{
  const inv = startingInventory();
  const n = startingNeeds();
  const r = buy('rano', 500, inv, n);
  check('Sans assez d’argent, rien n’est acheté', r.money === 500 && inv.rano === startingInventory().rano);
  const r2 = buy('cigarettes', 5000, inv, n);
  check('Un paquet ajoute 5 cigarettes et coûte son prix', inv.cigarettes === 10 && r2.money === 5000 - SHOP_ITEMS.cigarettes.price);
  n.hunger = 90;
  const r3 = buy('vary', 2000, inv, n);
  check('Le vary se mange sur place', n.hunger === 20 && inv.vary === 0 && r3.money === 0);
}
{
  const inv = startingInventory();
  const n = startingNeeds();
  n.thirst = 80;
  inv.rano = 1;
  const m1 = consume('rano', inv, n);
  const m2 = consume('rano', inv, n);
  check('Boire de l’eau fait baisser la soif, une fois par bouteille', m1 !== null && m2 === null && n.thirst === 40 && inv.rano === 0);
  n.hunger = 10;
  inv.mofo = 1;
  consume('mofo', inv, n);
  check('Une jauge ne passe jamais sous 0', n.hunger === 0);
}

// --- pompe ---
{
  const r = pumpFuel(50, 100000, 1);
  check('La pompe débite et fait payer', r.fuelPercent > 50 && r.money === 100000 - (r.fuelPercent - 50) * FUEL_PRICE_PER_PERCENT && r.stop === null);
  const full = pumpFuel(99.5, 100000, 1);
  check('La pompe s’arrête au plein', full.fuelPercent === 100 && full.stop === 'plein');
  const broke = pumpFuel(20, FUEL_PRICE_PER_PERCENT * 2, 1);
  check('La pompe s’arrête quand l’argent manque', broke.stop === 'argent' && broke.money >= 0 && Math.abs(broke.fuelPercent - 22) < 1e-9);
}

// --- marche ---
const straight: RoadQuery = { getRoadX: () => 0, getRoadY: () => 0, getRoadSlopeX: () => 0, getRoadCurvature: () => 0 };
const farBus = { x: 100, z: 0, yaw: 0, halfLen: 2.55, halfWid: 1.05 };
const bounds = { zMin: 0, zMax: 1000, tunnel: [400, 460] as [number, number] };
{
  const w: Walker = { x: 0, z: 100, yaw: 0, pitch: 0, bob: 0 };
  for (let i = 0; i < 60; i++) walkStep(w, { forward: 1, strafe: 0, turn: 0, run: false }, 1 / 60, straight, bounds, farBus);
  check('On marche à 1,5 m/s droit devant', Math.abs(w.z - 101.5) < 1e-6 && Math.abs(w.x) < 1e-9, `z ${w.z.toFixed(3)}`);
  for (let i = 0; i < 600; i++) walkStep(w, { forward: 0, strafe: 1, turn: 0, run: true }, 1 / 60, straight, bounds, farBus);
  check('Les façades bornent la rue', Math.abs(Math.abs(w.x) - WALK.corridor) < 1e-9, `x ${w.x.toFixed(2)}`);
  check('Pas à droite (yaw 0, regard +z) : vers -x', w.x < 0);
  w.z = 430;
  walkStep(w, { forward: 0, strafe: 0, turn: 0, run: false }, 1 / 60, straight, bounds, farBus);
  check('Le tunnel est plus étroit', Math.abs(w.x) <= WALK.tunnelCorridor + 1e-9);
}
{
  const bus = { x: 0, z: 0, yaw: 0.3, halfLen: 2.55, halfWid: 1.05 };
  const p = { x: 0.2, z: 0.5 };
  const was = pushOutOfBox(p, bus);
  const again = pushOutOfBox({ ...p }, bus, WALK.busPad - 1e-6);
  check('On ne traverse pas le taxi-be', was && !again, `poussé en (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
  check('Hors de la caisse, rien ne bouge', !pushOutOfBox({ x: 5, z: 0 }, bus));
}
{
  check('Une voiture lancée renverse le piéton', carHitsWalker(0.3, 10.5, 0, 10, 1, 2, 2, 0.9, 8));
  check('Une voiture à l’arrêt ne tue pas', !carHitsWalker(0.3, 10.5, 0, 10, 1, 2, 2, 0.9, 0.5));
  check('Le piéton sur le trottoir est épargné', !carHitsWalker(6, 10, 3, 10, -1, 2, 2, 0.9, 8));
}

// --- vessie, pipi, doigt d'honneur ---
{
  const n = startingNeeds();
  const inv = startingInventory();
  const b0 = n.bladder;
  consume('rano', inv, n);
  check('Boire remplit la vessie', n.bladder > b0, `${b0} → ${n.bladder}`);
  n.bladder = 99.9;
  const s0 = n.stress;
  tickNeeds(n, 10, { fast: false, walking: false });
  check('Vessie pleine : l’envie stresse', n.stress > s0 + 10 * NEEDS_RATES.stressCalm);
  const msg = wetSelf(n);
  check('À 100 %, on se fait dessus (vessie vidée, stress en plus)', msg !== null && n.bladder === 0 && n.stress >= s0 + GESTURES.wetStress);
  check('Sinon, rien', wetSelf(n) === null);
  n.bladder = 70;
  n.stress = 50;
  let t = 0;
  while (peeStep(n, 0.1)) t += 0.1;
  check('Pipi : la vessie se vide en quelques secondes', n.bladder === 0 && t > 3 && t < 8, `${t.toFixed(1)} s`);
  check('Pipi détend', n.stress < 50);
  check('Vessie vide : plus de pipi', !peeStep(n, 0.1));
  n.stress = 3;
  middleFinger(n);
  check('Doigt d’honneur : stress en moins, jamais sous 0', n.stress === 0);
}

console.log(`${ok}/${total} vérifications passées`);
if (ok !== total) process.exit(1);
