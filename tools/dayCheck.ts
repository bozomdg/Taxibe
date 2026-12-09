/**
 * tools/dayCheck.ts — Banc de l'horloge et de la lumière du jour, de la maison du chauffeur
 * et de la sauvegarde (src/engine/gameClock.ts, src/engine/home.ts, src/engine/saveGame.ts).
 *
 *   npx esbuild tools/dayCheck.ts --bundle --platform=node --outfile=dayCheck.cjs && node dayCheck.cjs
 */
import { TAXIBE_LINES } from '../src/data/madagascarData';
import { addHours, advanceClock, CLOCK, dayKeys, dayLightAt, formatClock, isNight, newClock } from '../src/engine/gameClock';
import { BED, chooseHomeZ, HOME, homeFrame, homeWalls, homeZone, toPlot, toWorld, WAKE, type SiteQuery } from '../src/engine/home';
import { newMaintenance } from '../src/engine/maintenance';
import { inZone, WALK, walkStep, type FootInput, type Walker } from '../src/engine/onFoot';
import { readSave, SAVE_KEY, validSave, writeSave, type KeyValueStore, type SaveData } from '../src/engine/saveGame';
import { startingInventory, startingNeeds } from '../src/engine/survival';
import type { RoadQuery } from '../src/engine/vehiclePhysics';

let ok = 0;
let total = 0;
const check = (name: string, pass: boolean, detail = '') => {
  total++;
  if (pass) ok++;
  console.log(`${pass ? 'OK   ' : 'ECHEC'} | ${name}${detail ? ` — ${detail}` : ''}`);
};
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

// --- horloge ---
{
  const c = newClock(CLOCK.startHour.golden);
  check('Départ : Jour 1, 17:30', formatClock(c) === 'Jour 1, 17:30', formatClock(c));
  const h = advanceClock(c, CLOCK.realSecondsPerHour);
  check('5 minutes réelles font 1 h de jeu', h === 1 && formatClock(c) === 'Jour 1, 18:30', formatClock(c));
  addHours(c, 6);
  check('Minuit passé, le jour change', c.day === 2 && near(c.hour, 0.5), formatClock(c));
  addHours(c, 49);
  check('Deux jours et une heure plus tard', c.day === 4 && near(c.hour, 1.5), formatClock(c));
  check('Minutes tronquées, jamais « 24:00 »', formatClock(newClock(23.99999)) === 'Jour 1, 23:59');
  check('La nuit va de 19 h à 6 h', isNight(19) && isNight(2) && isNight(5.99) && !isNight(6) && !isNight(18.99));
}

// --- lumière du jour ---
{
  const line = TAXIBE_LINES[0];
  const keys = dayKeys({ top: line.skyTopHex, horizon: line.skyHorizonHex });
  const at = (h: number) => dayLightAt(keys, h, { ...keys[0][1] });
  // les deux ambiances d'origine du menu (TaxibeCanvas3D : exposition, brume, soleil)
  const noon = at(12);
  check('Midi reprend l’ancienne ambiance « Midi »',
    noon.exposure === 1.08 && noon.fogDensity === 0.0021 && noon.sunX === 60 && noon.sunY === 105 && noon.sunZ === -40 &&
    noon.env === 1 && noon.lightsOn === 0);
  const gold = at(17.5);
  check('17 h 30 reprend l’ancien coucher de soleil',
    gold.exposure === 1.15 && gold.fogDensity === 0.0026 && gold.sunX === 115 && gold.sunY === 34 && gold.sunZ === 70 &&
    gold.env === 0.9 && gold.lightsOn === 1 && gold.skyTop === parseInt(line.skyTopHex.replace('#', ''), 16) &&
    gold.skyBottom === parseInt(line.skyHorizonHex.replace('#', ''), 16));
  check('La nuit, la ville est éclairée ; le matin, éteinte', at(1).lightsOn === 1 && at(1).daylight < 0.2 && at(10).lightsOn === 0);
  check('Les lampes s’allument vers 17 h, pas avant', at(16.9).lightsOn === 0 && at(17.25).lightsOn > 0.3);
  let jump = 0;
  let lowDisc = 90;
  for (let m = 0; m < 24 * 60; m++) {
    const a = at(m / 60);
    const b = at((m + 1) / 60);
    jump = Math.max(jump, Math.abs(b.sunI - a.sunI), Math.abs(b.exposure - a.exposure) * 2, Math.abs(b.lightsOn - a.lightsOn));
    // le disque n'est montré (TaxibeCanvas3D) que pour sunI >= 0,4 : jamais plus bas que son rayon sous l'horizon
    if (a.sunI >= 0.4) lowDisc = Math.min(lowDisc, (Math.atan2(a.sunY, Math.hypot(a.sunX, a.sunZ)) * 180) / Math.PI);
  }
  check('La lumière change en douceur, minuit compris', jump < 0.06 && at(23.999).lightsOn === at(0).lightsOn, `saut max ${jump.toFixed(3)} par minute`);
  check('Soleil ou lune affichés au-dessus de l’horizon (au lever, juste à cheval)', lowDisc > -2.7, `${lowDisc.toFixed(2)}°`);
  check('Soleil caché au crépuscule, lune la nuit', at(18.3).sunI < 0.4 && at(12).sunI >= 0.4 && at(2).sunI >= 0.4);
}

// --- emplacement de la maison ---
{
  const site = (over: Partial<SiteQuery> = {}): SiteQuery => ({
    routeLength: 2400,
    stops: [40],
    services: [],
    avoid: [],
    groundH: () => -0.12,
    roadY: () => 0,
    ...over
  });
  check('Terrain plat : premier endroit libre après le départ', chooseHomeZ(site()) === 90);
  check('Pas sur un arrêt', chooseHomeZ(site({ stops: [40, 100] })) === 135);
  check('Pas devant une épicerie, une pompe ou un garage', chooseHomeZ(site({ services: [95] })) === 123);
  check('Ni dans le tunnel ni au bord du lac', chooseHomeZ(site({ avoid: [[60, 400]] })) === 420);
  check('Pas sur une butte qui percerait la dalle', chooseHomeZ(site({ groundH: (z) => (z < 300 ? 2 : -0.1) })) === 315);
  check('Pas dans une rue en pente', chooseHomeZ(site({ roadY: (z) => (z < 500 ? z * 0.05 : 25) })) === 498);
  check('Sans terrain parfait : le moins bossu', chooseHomeZ(site({ groundH: (z) => 5 - z / 1000 })) === 1599);
}

// --- repère de la parcelle ---
{
  const slanted: RoadQuery = { getRoadX: (z) => 0.5 * z, getRoadY: () => 3, getRoadSlopeX: () => 0.5, getRoadCurvature: () => 0 };
  const f = homeFrame(slanted, 200);
  const p = toWorld(f, 12, 3);
  const back = toPlot(f, p.x, p.z);
  check('Repère de la parcelle : aller-retour exact', near(back.a, 12, 1e-9) && near(back.l, 3, 1e-9));
  // même normale que le terrain (makeTerrainSampler) : (1, -pente) / longueur, côté -x
  const len = Math.hypot(0.5, 1);
  const q = toWorld(f, 10, 0);
  check('La parcelle est à droite à l’aller, d’équerre avec la route',
    near(q.x, 100 + (HOME.side * 10) / len, 1e-9) && near(q.z, 200 - (0.5 * HOME.side * 10) / len, 1e-9) && HOME.side === -1);
  check('Le sol de la cour est au ras de la chaussée', near(f.y, 3.02, 1e-9));
}

// --- marcher dans la cour et la maison ---
{
  const flat: RoadQuery = { getRoadX: () => 0, getRoadY: () => 0, getRoadSlopeX: () => 0, getRoadCurvature: () => 0 };
  const f = homeFrame(flat, 200);
  const zone = homeZone(f);
  const farBus = { x: 100, z: 0, yaw: 0, halfLen: 2.55, halfWid: 1.05 };
  const walk = (w: Walker, input: Partial<FootInput>, seconds: number, doorOpen: boolean) => {
    const full: FootInput = { forward: 0, strafe: 0, turn: 0, run: false, ...input };
    const bounds = { zMin: 0, zMax: 2400, tunnel: null, zones: [zone], walls: homeWalls(f, doorOpen) };
    for (let i = 0; i < Math.round(seconds * 60); i++) walkStep(w, full, 1 / 60, flat, bounds, farBus);
    return toPlot(f, w.x, w.z);
  };
  const t = HOME.wall / 2;
  // dans la rue face à la porte (regard vers -x, côté maison)
  const w: Walker = { x: -6, z: 200, yaw: -Math.PI / 2, pitch: 0, bob: 0 };
  let p = walk(w, { forward: 1 }, 5, false);
  check('Porte fermée : on s’arrête devant', near(p.a, HOME.front - t - WALK.wallPad), `a ${p.a.toFixed(2)}`);
  p = walk(w, { forward: 1 }, 2, true);
  check('Porte ouverte : on entre', p.a > HOME.front + t, `a ${p.a.toFixed(2)}`);
  p = walk(w, { forward: 1 }, 10, true);
  check('Le mur du fond arrête le pas', near(p.a, HOME.back - t - WALK.wallPad), `a ${p.a.toFixed(2)}`);
  // pas à gauche (strafe -1) : vers +z, donc +l sur une route droite
  p = walk(w, { strafe: -1 }, 5, true);
  check('Le mur de côté aussi', near(p.l, HOME.halfLen - t - WALK.wallPad), `l ${p.l.toFixed(2)}`);

  const bed: Walker = { ...toWorld(f, BED.a, BED.l), yaw: 0, pitch: 0, bob: 0 };
  p = walk(bed, {}, 1 / 60, true);
  check('On ne traverse pas le lit',
    Math.abs(p.a - BED.a) >= BED.ha + WALK.wallPad - 1e-9 || Math.abs(p.l - BED.l) >= BED.hl + WALK.wallPad - 1e-9);
  check('Réveil à portée du lit, hors du lit, dans la pièce',
    Math.hypot(WAKE.a - BED.a, WAKE.l - BED.l) < HOME.bedReach &&
      WAKE.a < BED.a - BED.ha - WALK.wallPad &&
      WAKE.a > HOME.front + t + WALK.wallPad &&
      Math.abs(WAKE.l) < HOME.halfLen - t - WALK.wallPad);

  // l'allée entre la maison et le mur de clôture
  const y: Walker = { x: -6, z: 206.5, yaw: -Math.PI / 2, pitch: 0, bob: 0 };
  p = walk(y, { forward: 1 }, 12, false);
  check('L’allée le long de la maison mène au fond de la parcelle', near(p.a, HOME.plotBack) && inZone(y, zone), `a ${p.a.toFixed(2)}`);
  p = walk(y, { strafe: -1, run: true }, 3, false);
  check('Pas de sortie par le côté de la parcelle', near(p.l, HOME.plotHalf), `l ${p.l.toFixed(2)}`);
  p = walk(y, { forward: -1 }, 10, false);
  check('On revient dans la rue', !inZone(y, zone) && Math.abs(y.x) <= WALK.corridor, `x ${y.x.toFixed(2)}`);
  // à côté de la parcelle, les façades bornent toujours la rue
  const s: Walker = { x: -6, z: 215, yaw: -Math.PI / 2, pitch: 0, bob: 0 };
  walk(s, { forward: 1 }, 5, false);
  check('À côté de la cour, la rue reste bornée', near(s.x, -WALK.corridor), `x ${s.x.toFixed(2)}`);
  // vehiclePhysics borne le taxi-be à 9,6 m de l'axe ; demi-largeur de sa caisse : 1,05 m
  check('Le taxi-be se gare dans la cour sans toucher la façade', 9.6 + 1.05 < HOME.front - t);
  // le plus long des taxi-be fait ≈ 7 m : garé sur la place, il laisse passer par la porte
  check('Garé sur la place « P », il ne bouche pas la porte',
    Math.abs(HOME.parkL) - 3.5 - WALK.busPad >= HOME.doorHalf - WALK.wallPad && Math.abs(HOME.parkL) + HOME.parkLen / 2 <= HOME.plotHalf + 0.6);
}

// --- sauvegarde ---
const sample = (): SaveData => ({
  v: 1,
  lineId: TAXIBE_LINES[0].id,
  vehicleId: 'mercedes-307d',
  day: 3,
  hour: 6.25,
  money: 15200,
  needs: { ...startingNeeds(), fatigue: 12 },
  inventory: startingInventory(),
  maint: newMaintenance(),
  bus: { z: 95.5, laneOffset: -8.9, routeDir: -1, fuel: 41.2, battery: 77, engineHealth: 88, clutchWear: 0.12, suspension: 93, odometerKm: 142861.4 },
  savedAt: '2026-12-09T08:00:00.000Z'
});
/** JSON aux clés triées : compare deux objets sans dépendre de l'ordre des champs */
const canon = (v: unknown) =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x
  );
const memory = () => {
  const data = new Map<string, string>();
  const store: KeyValueStore = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  return { data, store };
};
{
  const { data, store } = memory();
  const s = sample();
  check('Sauvegarde écrite', writeSave(store, s) && data.has(SAVE_KEY));
  check('… et relue à l’identique', canon(readSave(store)) === canon(s));
  const refusing: KeyValueStore = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
  check('Navigateur qui refuse : faux, sans planter', writeSave(refusing, s) === false);
  check('Rien à relire : null', readSave(memory().store) === null);
  data.set(SAVE_KEY, '{pas du json');
  check('Fichier illisible : null', readSave(store) === null);
  const locked: KeyValueStore = { getItem: () => { throw new Error('denied'); }, setItem: () => undefined };
  check('Stockage inaccessible : null', readSave(locked) === null);
}
{
  // une sauvegarde retouchée à la main est refusée au premier champ incohérent
  const fresh = () => JSON.parse(JSON.stringify(sample()));
  const spoilers: [string, (s: ReturnType<typeof fresh>) => void][] = [
    ['version inconnue', (s) => (s.v = 2)],
    ['jour 0', (s) => (s.day = 0)],
    ['jour non entier', (s) => (s.day = 1.5)],
    ['heure 25', (s) => (s.hour = 25)],
    ['argent en texte', (s) => (s.money = '1000000')],
    ['faim à 101 %', (s) => (s.needs.hunger = 101)],
    ['fatigue absente', (s) => delete s.needs.fatigue],
    ['demi-bouteille d’eau', (s) => (s.inventory.rano = 0.5)],
    ['batterie disparue', (s) => delete s.maint.parts.battery],
    ['alerte de pièce 3', (s) => (s.maint.parts.belt.warn = 3)],
    ['101 courroies en poche', (s) => (s.maint.stock.belt = Array.from({ length: 101 }, () => ({ cond: 100 })))],
    ['sens de marche 0', (s) => (s.bus.routeDir = 0)],
    ['embrayage usé à 200 %', (s) => (s.bus.clutchWear = 2)],
    ['gasoil négatif', (s) => (s.bus.fuel = -0.0001)]
  ];
  for (const [name, spoil] of spoilers) {
    const raw = fresh();
    spoil(raw);
    check(`Refusée : ${name}`, validSave(raw) === null);
  }
  const raw = fresh();
  raw.hour = 24;
  raw.hack = '<script>';
  raw.savedAt = 'x'.repeat(500);
  const v = validSave(raw);
  check('24 h devient 0 h ; champs en trop et textes trop longs écartés',
    v !== null && v.hour === 0 && !('hack' in v) && v.savedAt.length === 40);
}

console.log(`${ok}/${total} vérifications passées`);
if (ok !== total) process.exit(1);
