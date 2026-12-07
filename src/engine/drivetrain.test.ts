import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GEAR_RATIOS, REDLINE_RPM, engineRpm, nextGear, shiftGear, wheelForce } from './drivetrain.ts';

/** Plein gaz depuis l'arrêt sur une pente constante */
function drive(seconds: number, mass: number, slope: number, acceleration = 1) {
  const load = mass * 9.81;
  const resist = load * (slope + 0.024);
  let v = 0;
  let gear = 1;
  let shifts = 0;
  for (let t = 0; t < seconds; t += 0.01) {
    const next = nextGear(gear, { acceleration }, v, 0.4, load, resist);
    if (next !== gear) shifts++;
    gear = next;
    v += ((wheelForce({ acceleration }, GEAR_RATIOS[gear], v, 0.4, load) - resist) / mass) * 0.01;
  }
  return { kmh: v * 3.6, shifts };
}

test('un Sprinter atteint 50 km/h en 4 à 8 secondes, plus lentement une fois plein', () => {
  assert.ok(drive(4, 3100, 0).kmh < 50);
  assert.ok(drive(8, 3100, 0).kmh > 50);
  assert.ok(drive(6, 4100, 0).kmh < drive(6, 3100, 0).kmh - 5);
});

test('un 307D plein démarre dans la côte du Rova (20 %)', () => {
  assert.ok(drive(10, 4600, 0.207, 0.88).kmh > 15);
});

test('en côte, la boîte garde son rapport au lieu de passer et rétrograder sans fin', () => {
  for (const slope of [0.05, 0.1, 0.15, 0.2]) assert.ok(drive(60, 4100, slope).shifts <= 4, `pente ${slope}`);
});

test('à la main, la boîte garde le rapport choisi, coupe au régime maxi et refuse d’emballer le moteur', () => {
  const R = 0.35;
  const box = { gearIndex: 1, manual: false };
  shiftGear(box, 1, 4, R);
  assert.deepEqual(box, { gearIndex: 2, manual: true });
  // Là où l'automatique passerait la 3e, on reste en 2e, sans poussée au-delà du régime maxi
  const fast = 15;
  assert.equal(nextGear(2, { acceleration: 1 }, 12, R, 30000, 500), 3);
  assert.equal(nextGear(2, { acceleration: 1 }, 12, R, 30000, 500, true), 2);
  assert.ok(engineRpm(fast, GEAR_RATIOS[2], R) > REDLINE_RPM);
  assert.equal(wheelForce({ acceleration: 1 }, GEAR_RATIOS[2], fast, R, 30000), 0);
  // 1re à 50 km/h : refusée
  shiftGear(box, -1, 14, R);
  assert.equal(box.gearIndex, 2);
  // Presque calé en 5e : elle rétrograde quand même
  assert.equal(nextGear(5, { acceleration: 1 }, 3, R, 30000, 500, true), 4);
});

test('○ en 1re ou à l’arrêt rend la boîte automatique ; rien ne bouge en 5e ni en marche arrière', () => {
  for (const gearIndex of [0, 1]) {
    const box = { gearIndex, manual: true };
    shiftGear(box, -1, 0, 0.35);
    assert.deepEqual(box, { gearIndex, manual: false });
  }
  for (const [gearIndex, step] of [[5, 1], [-1, 1], [-1, -1]] as const) {
    const box = { gearIndex, manual: false };
    shiftGear(box, step, 0, 0.35);
    assert.deepEqual(box, { gearIndex, manual: false });
  }
});
