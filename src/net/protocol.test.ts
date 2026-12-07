// Vérification des données reçues des autres joueurs : npm test
import assert from 'node:assert/strict';
import test from 'node:test';
import { readSnapshot } from './protocol.ts';

const good = {
  id: 'x',
  z: 120,
  laneOffset: -3,
  yaw: 0,
  vForward: 9,
  routeDir: -1,
  braking: false,
  steerAngle: 0,
  tSent: 1,
  vehicle: 'mazda-bongo',
  paint: '#2E8B57',
  passengers: 12,
  cars: [[4, 130, -3.05, 8, 1, 0, -1]],
  crossings: [[0, 0.4, 1]],
  hits: [[1, 12, 3, 120, 0, 9, 1]],
  boarding: [2, 1, 0.5, 3, 7],
  police: [0, 1, 100, -3, 12, 1, 0, -1]
};

test('l’état d’un autre joueur passe tel quel, avec l’identité vérifiée par l’hôte', () => {
  assert.deepEqual(readSnapshot(good, 'vrai'), { ...good, id: 'vrai' });
});

test('un état abîmé est refusé ou nettoyé, jamais affiché', () => {
  for (const bad of [null, 5, {}, { ...good, z: NaN }, { ...good, yaw: '1' }]) assert.equal(readSnapshot(bad, 'a'), null);
  const cleaned = readSnapshot({ ...good, cars: [[1, 2], [4, 1, 1, 1, 1, 1, null], good.cars[0]], hits: 'x', boarding: [1], police: {}, paint: 'url(x)' }, 'a');
  assert.deepEqual(cleaned?.cars, good.cars);
  assert.deepEqual([cleaned?.hits, cleaned?.boarding, cleaned?.police, cleaned?.paint], [[], null, null, '#1D7EC2']);
});
