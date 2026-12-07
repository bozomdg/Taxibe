import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GEAR_RATIOS, nextGear, wheelForce } from './drivetrain.ts';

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
