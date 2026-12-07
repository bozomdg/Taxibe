import assert from 'node:assert/strict';
import test from 'node:test';
import { padReader, readPad } from './gamepad.ts';

const pad = (down: Record<number, number>, axes: number[] = [0, 0, 0, 0], id = '', mapping: GamepadMappingType = 'standard') => ({
  id,
  mapping,
  axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ value: down[i] ?? 0, pressed: !!down[i], touched: !!down[i] }))
});

test('PS4, PS5, Xbox : gâchettes et stick dosés, chaque touche à sa place', () => {
  const s = readPad(pad({ 7: 0.4, 6: 0.02, 0: 1, 2: 1, 14: 1 }, [-1, 0, 0, 0]));
  assert.deepEqual([s.throttle, s.brake, s.steer], [0.4, 0, 1]);
  assert.deepEqual([...s.held].sort(), ['beer', 'horn', 'up']);
  assert.deepEqual([...readPad(pad({ 1: 1, 3: 1, 12: 1, 15: 1 })).held].sort(), ['camera', 'cigarette', 'down', 'toka']);
});

test('un stick usé ne tire pas au repos, et reste fin autour du centre', () => {
  assert.equal(Math.abs(readPad(pad({}, [0.1, 0, 0, 0])).steer), 0);
  const half = readPad(pad({}, [0.5, 0, 0, 0])).steer;
  assert.ok(half < -0.15 && half > -0.4, `${half}`);
  assert.equal(readPad(pad({}, [1, 0, 0, 0])).steer, -1);
});

test('manettes USB inconnues du navigateur : R1/R2, L1/L2, croix sur un axe, ✕ selon la marque', () => {
  const hat = (v: number) => [0, 0, 0, 0, 0, 0, 0, 0, 0, v];
  const ps2 = 'USB Gamepad (Vendor: 0810 Product: 0001)';
  assert.ok(readPad(pad({ 2: 1 }, hat(9 / 7), ps2, '')).held.has('up'));
  assert.ok(readPad(pad({ 1: 1 }, hat(9 / 7), 'PC Controller (Vendor: 1234 Product: 0001)', '')).held.has('up'));
  for (const i of [5, 7]) assert.equal(readPad(pad({ [i]: 1 }, hat(9 / 7), ps2, '')).throttle, 1);
  for (const i of [4, 6]) assert.equal(readPad(pad({ [i]: 1 }, hat(9 / 7), ps2, '')).brake, 1);
  for (const [v, b] of [[-1, 'cigarette'], [-3 / 7, 'toka'], [5 / 7, 'beer']] as const) assert.deepEqual([...readPad(pad({}, hat(v), ps2, '')).held], [b]);
  for (const rest of [9 / 7, 23 / 7]) assert.equal(readPad(pad({}, hat(rest), ps2, '')).held.size, 0);
});

test('une touche tenue ne compte qu’une fois, et sans manette rien ne bouge', () => {
  let pads: unknown[] = [null];
  Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
  const read = padReader();
  assert.deepEqual([read().throttle, read().steer, read().pressed('up')], [0, 0, false]);
  pads = [{ ...pad({}), timestamp: 5 }, null, { ...pad({ 0: 1 }), timestamp: 9 }];
  assert.deepEqual([read().pressed('up'), read().pressed('up'), read().held.has('up')], [true, false, true]);
});
