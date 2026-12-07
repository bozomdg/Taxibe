// Vérification de la caisse et de l'atelier : npm test
import assert from 'node:assert/strict';
import test from 'node:test';
import { TAXIBE_VEHICLES } from '../data/madagascarData.ts';
import { MAX_LEVEL, PARTS, buyPart, earn, parseSave, partPrice, pay, repaint, tune } from './wallet.ts';

const bus = TAXIBE_VEHICLES[0];
const engine = PARTS[0];

test('la caisse encaisse, paie et ne passe jamais sous zéro', () => {
  const start = parseSave(null);
  assert.equal(earn(start, 4200).ariary, start.ariary + 4200);
  assert.equal(earn(start, -999999).ariary, 0);
  assert.equal(pay(start, start.ariary).ariary, 0);
  assert.equal(pay(start, start.ariary + 1), start, 'achat refusé sans argent');
});

test('une pièce coûte son prix, monte d’un niveau et s’arrête au maximum', () => {
  let save = earn(parseSave(null), 1e6);
  for (let level = 0; level < MAX_LEVEL; level++) {
    const before = save.ariary;
    save = buyPart(save, bus.id, engine);
    assert.equal(before - save.ariary, partPrice(engine, level));
    assert.equal(save.levels[bus.id].engine, level + 1);
  }
  assert.equal(buyPart(save, bus.id, engine), save);
  assert.ok(tune(bus, save).acceleration > bus.acceleration);
  assert.equal(tune(TAXIBE_VEHICLES[1], save).acceleration, TAXIBE_VEHICLES[1].acceleration, 'les autres véhicules ne changent pas');
});

test('la peinture se garde et une sauvegarde abîmée redonne une partie neuve', () => {
  const save = repaint(earn(parseSave(null), 1e6), bus.id, '#123456');
  assert.equal(tune(bus, parseSave(JSON.stringify(save))).stripeHex, '#123456');
  for (const raw of ['', '{', 'null', '{"ariary":"x"}', '{"ariary":5}']) assert.equal(parseSave(raw).ariary, 3600);
});
