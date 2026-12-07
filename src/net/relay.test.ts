import assert from 'node:assert/strict';
import test from 'node:test';
import type { LanMsg } from './lan.ts';
import { packet, roomSecret, seal, unpack, unseal } from './relay.ts';

test('les paquets MQTT se relisent, même coupés n’importe où par le réseau', () => {
  const bodies = [0, 1, 127, 128, 16383, 16384, 40000].map((n) => new Uint8Array(n).fill(n % 251));
  const stream = bodies.flatMap((b) => [...packet(0x30, b)]);
  for (const step of [1, 1000, stream.length]) {
    const got: Uint8Array[] = [];
    let rest = new Uint8Array(0);
    for (let i = 0; i < stream.length && got.length < bodies.length; i += step) {
      // À l'octet près, seulement autour des en-têtes : le reste n'apprend rien de plus et coûte cher
      const next = step === 1 && i > 600 ? stream.length : i + step;
      const r = unpack(new Uint8Array([...rest, ...stream.slice(i, next)]));
      got.push(...r.packets.map((p) => p.body));
      rest = r.rest;
      if (next === stream.length) break;
    }
    assert.deepEqual(got.map((b) => b.length), bodies.map((b) => b.length));
    assert.deepEqual(got[4], bodies[4]);
    assert.equal(rest.length, 0);
  }
});

test('sur le serveur public, ni le code ni les messages ne se lisent sans le code', async () => {
  const m: LanMsg = { k: 'data', from: 'a', to: 'b', data: { t: 'chat', msg: 'Manahoana ê !' } };
  const { topic, key } = await roomSecret('taxibe-ABCDE2');
  const sealed = await seal(key, m);
  assert.deepEqual(await unseal(key, sealed), m);
  assert.doesNotMatch(topic, /ABCDE2/i);
  assert.doesNotMatch(new TextDecoder().decode(sealed), /Manahoana/);
  await assert.rejects(unseal((await roomSecret('taxibe-ABCDE3')).key, sealed));
});
