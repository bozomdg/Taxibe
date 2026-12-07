// Vérification de la caisse et de l'atelier : npm test
import assert from 'node:assert/strict';
import test from 'node:test';
import { TAXIBE_VEHICLES } from '../data/madagascarData.ts';
import {
  LOAN,
  MAX_LEVEL,
  PARTS,
  SEIZURE_DEBT,
  addInterest,
  borrow,
  buyPart,
  earn,
  parseSave,
  partPrice,
  pay,
  repaint,
  repay,
  tune
} from './wallet.ts';

const bus = TAXIBE_VEHICLES[0];
const engine = PARTS[0];

test('la caisse encaisse, paie et ne passe jamais sous zéro', () => {
  const start = parseSave(null);
  assert.equal(earn(start, 4200).ariary, start.ariary + 4200);
  assert.equal(earn(start, -1000).ariary, start.ariary - 1000);
  assert.equal(pay(start, start.ariary).ariary, 0);
  assert.equal(pay(start, start.ariary + 1), start, 'achat refusé sans argent');
});

test('ce que la caisse ne peut pas payer devient une dette, que les recettes remboursent', () => {
  const hurt = earn(parseSave(null), -23600);
  assert.deepEqual([hurt.ariary, hurt.debt], [0, 20000]);
  const worked = earn(hurt, 4200);
  assert.deepEqual([worked.ariary, worked.debt], [2100, 17900], 'la moitié de la recette rembourse');
  assert.deepEqual([repay(worked, 1e9).ariary, repay(worked, 1e9).debt], [0, 15800], 'on ne rembourse que ce qu’on a');
  assert.equal(addInterest(hurt).debt, 21000);
  const ruined = earn(hurt, -SEIZURE_DEBT);
  assert.equal(earn(ruined, 4200).ariary, 0, 'recette saisie');
  assert.ok(addInterest(ruined).debt - ruined.debt < 8000, 'les intérêts restent en dessous d’un trajet');
  const last = earn({ ...hurt, debt: 500 }, 4200);
  assert.deepEqual([last.ariary, last.debt], [3700, 0]);
});

test('on emprunte jusqu’à un plafond, et une vieille sauvegarde n’a pas de dette', () => {
  let save = parseSave('{"ariary":0,"levels":{},"paint":{}}');
  assert.equal(save.debt, 0);
  for (let i = 0; i < 10; i++) save = borrow(save);
  assert.deepEqual([save.ariary, save.debt], [3 * LOAN, 3 * LOAN]);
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
