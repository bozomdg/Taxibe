// Vérification des chocs, des factures, des renversements, de la police et du partage à plusieurs : npm test
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHASE_SECONDS,
  atFault,
  bill,
  fine,
  follow,
  impact,
  knockDown,
  nearest,
  newBody,
  newChase,
  pursue,
  stepBody,
  stepChase,
  stepCrash,
  type Crash
} from './roadEvents.ts';

test('un choc garde la quantité de mouvement et secoue plus la petite voiture', () => {
  const [bus, car] = impact(12, 2800, 0, 780);
  assert.ok(Math.abs(bus * 2800 + car * 780 - 12 * 2800) < 1e-6);
  assert.ok(car > 12 * 0.8 && bus > 6 && bus < 12);
});

test('une voiture accidentée glisse, s’arrête, puis reprend sa voie', () => {
  const car = { zPos: 0, laneX: -3.05, baseLaneX: -3.05, dir: 1 as const };
  const crash: Crash = { vz: 10, vx: 3, yaw: 0, spin: 3, t: 0 };
  let t = 0;
  while (!stepCrash(car, crash, 1 / 60) && t < 30) t += 1 / 60;
  assert.ok(t > 5 && t < 15, `${t} s`);
  assert.ok(car.zPos > 5 && Math.abs(car.laneX + 3.05) < 0.2);
});

test('un piéton renversé tombe devant, se relève et revient ; un zébu freine bien plus le taxibe', () => {
  const man = newBody(70);
  const keep = knockDown(man, 0, 10, 2800, 1);
  assert.ok(keep > knockDown(newBody(400), 0, 10, 2800, 1) && keep < 1);
  let far = 0;
  // Rue en descente de 10 %
  for (let t = 0; t < 30; t += 1 / 60) {
    stepBody(man, 1, 0, -0.1 * man.z, 1 / 60);
    far = Math.max(far, man.z);
  }
  assert.ok(far > 4 && far < 20, `${far} m`);
  assert.deepEqual([man.state, man.x, man.z, man.tilt], ['up', 1, 0, 0]);
});

test('plus on va vite, plus on paie, et seulement si on est en tort', () => {
  assert.deepEqual([bill('person', 20), bill('person', 40), bill('person', 60)], [11000, 29000, 59000]);
  assert.ok(bill('zebu', 40) > bill('person', 40) && bill('car', 40) < bill('person', 40));
  assert.equal(atFault(0, 8, false), false, 'percuté à l’arrêt');
  assert.equal(atFault(8, 10, false), true, 'on rentre dans la voiture de devant');
  assert.equal(atFault(2, 14, true), true, 'à contresens');
});

test('la police ne prend rien à un chauffeur sobre et en règle', () => {
  assert.equal(fine(0, false, false), 0);
  assert.equal(fine(19, false, false), 0, 'une bière');
  assert.ok(fine(38, false, false) > 0 && fine(0, true, false) > 0 && fine(0, false, true) > 0);
  assert.equal(fine(90, true, true), fine(90, false, false) + fine(0, true, false) + fine(0, false, true));
});

test('tous les joueurs désignent le même responsable, même à égale distance', () => {
  const a = { id: 'a', z: 0 };
  const b = { id: 'b', z: 100 };
  assert.equal(nearest([a, b], 30), a);
  assert.equal(nearest([a, b], 70), b);
  assert.equal(nearest([a, b], 50), nearest([b, a], 50));
});

test('un véhicule reçu 10 fois par seconde avance sans à-coups ni retard, et rejoint d’un coup sa place s’il est loin', () => {
  let shown = 0;
  let got = { z: 0, t: 0 };
  let jump = 0;
  for (let i = 1; i <= 180; i++) {
    const t = i / 60;
    if (i % 6 === 0) got = { z: 12 * t, t };
    const next = follow(shown, got.z, 12, t - got.t, 1 / 60);
    if (t > 1) jump = Math.max(jump, Math.abs(next - shown - 0.2));
    shown = next;
  }
  assert.ok(Math.abs(shown - 36) < 0.1 && jump < 0.02, `${shown} m, à-coup ${jump} m`);
  assert.equal(follow(0, 500, 0, 0, 1 / 60), 500);
});

test('poursuite : pris si on s’arrête, libre si on tient ou si on sème la police', () => {
  const run = (distance: number, speed: number, stuck = false) => {
    const chase = newChase();
    for (let t = 0; t < CHASE_SECONDS + 1; t += 0.1) {
      const end = stepChase(chase, distance, speed, stuck, 0.1);
      if (end) return [end, Math.round(t)];
    }
  };
  assert.equal(run(8, 0)?.[0], 'caught');
  assert.equal(run(10, 12)?.[0], 'escaped');
  assert.deepEqual(run(170, 20), ['escaped', 0]);
  assert.equal(run(8, 0, true)?.[0], 'escaped');
  assert.ok(pursue(-40, 15, -2.6).speed > 15 && pursue(10, 15, -2.6).speed < 15);
});
