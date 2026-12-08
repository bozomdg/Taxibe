// Banc de la pollution dynamique :
// npx esbuild tools/pollutionCheck.ts --bundle --format=esm --platform=node --outfile=x.mjs && node x.mjs
import * as THREE from 'three';
import {
  BAG_COUNT,
  createPedMind,
  newVehicleSample,
  thinkPedestrian,
  type TrashZone,
  UrbanPollution
} from '../src/engine/urbanPollution';

let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
};

const world = { groundY: () => 0, roadX: () => 0 };
const zones: TrashZone[] = [
  { x: 3, z: 50, off: 3, radius: 0.8, type: 'puddle' },
  { x: 9.15, z: 100, off: 9.15, radius: 1, type: 'trash' },
  { x: -9.15, z: 200, off: -9.15, radius: 1, type: 'trash' }
];
const make = () => new UrbanPollution(new THREE.Scene(), world, zones, []);

const alive = (p: UrbanPollution) => p.fx.life.reduce((n, l) => n + (l > 0 ? 1 : 0), 0);

/** Un sachet à 2 m sur le côté d'un véhicule : renvoie impulsion, durée de vol et distance. */
function gust(speed: number, fps: number, dist = 2) {
  const p = make();
  p.bags.update(0, 0, 0, 1, 0);
  const b = p.bags.bags[0];
  Object.assign(b, { x: dist, y: 0.05, z: 0, vx: 0, vy: 0, vz: 0, airborne: false, cool: 0 });
  p.bags.wake(0, 0, 0, 0, 1, speed, 2600, 2.4);
  const vy = b.vy;
  const lat = b.vx;
  let t = 0;
  while (b.airborne && t < 20) {
    t += 1 / fps;
    p.bags.update(1 / fps, t, 0, 1, 0);
  }
  return { vy, lat, t, d: Math.hypot(b.x - dist, b.z), airborne: b.airborne };
}

const slow = gust(5, 60);
const fast = gust(18, 60);
check('le sillage soulève le sachet (1,5 à 4,8 m/s)', slow.vy >= 1.5 && fast.vy <= 4.8, `${slow.vy.toFixed(2)} / ${fast.vy.toFixed(2)}`);
check('un véhicule plus rapide soulève plus fort', fast.vy > slow.vy && Math.abs(fast.lat) > Math.abs(slow.lat));
check('le sachet retombe et se repose', !fast.airborne && fast.t > 0.8 && fast.t < 20, `${fast.t.toFixed(1)} s`);
check('aucun envol au-delà de 6,5 m', gust(18, 60, 8).vy === 0);
const at30 = gust(14, 30);
const at60 = gust(14, 60);
check('vol comparable à 30 et 60 images/s', Math.abs(at30.t - at60.t) < 0.5 && Math.abs(at30.d - at60.d) < 1.2,
  `${at30.t.toFixed(2)}/${at60.t.toFixed(2)} s, ${at30.d.toFixed(1)}/${at60.d.toFixed(1)} m`);

for (const [off, dirZ, z0] of [[9.2, 1, 90], [8.6, -1, 110], [-9.0, 1, 190]]) {
  const p = make();
  p.bags.bags.forEach((b) => (b.airborne = false));
  const m = createPedMind(1);
  let z = z0;
  let closest = Infinity;
  let minLane = Infinity;
  let maxLane = 0;
  let maxStep = 0;
  for (let i = 0; i < 60 * 18; i++) {
    const before = m.dodge;
    const x = off + m.dodge;
    const pace = thinkPedestrian(m, p.env, x, 0, z, off, dirZ, 1 / 60);
    z += (dirZ * 1.3 * pace) / 60;
    maxStep = Math.max(maxStep, Math.abs(m.dodge - before));
    const lane = Math.abs(off + m.dodge);
    minLane = Math.min(minLane, lane);
    maxLane = Math.max(maxLane, lane);
    for (const o of zones) if (o.off * off > 0) closest = Math.min(closest, Math.hypot(off + m.dodge - o.off, z - o.z) - o.radius);
  }
  check(`piéton ${off} : contourne le tas`, closest > 0, `marge ${closest.toFixed(2)} m`);
  check(`piéton ${off} : reste sur le trottoir, sans à-coup, revient`,
    minLane >= 6.35 && maxLane <= 9.6 && maxStep < 0.1 && Math.abs(m.dodge) < 0.05,
    `${minLane.toFixed(2)}..${maxLane.toFixed(2)} m`);
}

{
  const p = make();
  const v = newVehicleSample();
  Object.assign(v, { id: 1, soot: 1, load: 1, speed: 12, z: 20, ez: 18, ey: 0.4 });
  for (let i = 0; i < 3000; i++) {
    p.vehicle(v, 1 / 60);
    p.update(1 / 60, 20, 1, 1, 400);
  }
  const n = alive(p);
  check('pool de particules borné et recyclé', n > 20 && n < 200, `${n} actives`);
  check('panache signalé aux piétons', p.fx.hazards.some((h) => h.until > 0));
  check('55 sachets, jamais plus', p.bags.bags.length === BAG_COUNT && p.bags.mesh.count === BAG_COUNT && BAG_COUNT === 55);
  check('les sachets suivent le joueur', p.bags.bags.every((b) => Math.abs(b.z - 20) < 135));
  check('positions finies', p.bags.bags.every((b) => Number.isFinite(b.x + b.y + b.z)) && p.fx.pos.every(Number.isFinite));
  p.dispose();
}
{
  const splash = (z: number) => {
    const p = make();
    const v = newVehicleSample();
    Object.assign(v, { id: 2, speed: 9, x: 3, z, soot: 0 });
    for (let i = 0; i < 6; i++) p.vehicle(v, 1 / 60);
    return alive(p);
  };
  check('éclaboussures seulement dans la flaque', splash(48.5) > 0 && splash(80) === 0);
}

console.log(failed ? `${failed} échec(s)` : 'tout passe');
process.exitCode = failed ? 1 : 0;
