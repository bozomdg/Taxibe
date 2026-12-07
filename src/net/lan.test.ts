import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LanPeer, lanRelay, type LanMsg } from './lan.ts';

/** Serveur et pages en mémoire, branchés sur le vrai relais */
function wifi() {
  const server: Record<string, (m: any, client: any) => void> = {};
  const pages: { send(event: string, m: LanMsg): void }[] = [];
  lanRelay({ on: (event, cb) => (server[event] = cb), send: (event, m) => pages.forEach((p) => p.send(event, m)) });
  const page = () => {
    const listeners = new Set<(m: LanMsg) => void>();
    const client = { send: (_: string, m: LanMsg) => listeners.forEach((cb) => cb(m)) };
    pages.push(client);
    return {
      on: (_: string, cb: (m: LanMsg) => void) => void listeners.add(cb),
      off: (_: string, cb: (m: LanMsg) => void) => void listeners.delete(cb),
      send: (event: string, m: any) => server[event](m, client),
      cut: () => server['vite:client:disconnect'](undefined, client)
    };
  };
  return { page };
}

test('huit joueurs se parlent par le relais, et un départ ne touche que le partant', () => {
  const { page } = wifi();
  const inbox: string[] = [];
  const left: string[] = [];
  const links: any[] = [];
  const host = new LanPeer('hote', page());
  host.on('connection', (c) => {
    links.push(c);
    c.on('data', (d: string) => inbox.push(`${c.peer}:${d}`));
    c.on('close', () => left.push(c.peer));
  });
  const heard: string[] = [];
  const guests = Array.from({ length: 7 }, (_, i) => {
    const channel = page();
    const conn = new LanPeer(`j${i}`, channel).connect('hote');
    conn.on('data', (d) => heard.push(`j${i}:${d}`));
    conn.send('salut');
    return channel;
  });
  assert.equal(inbox.length, 7);
  links.forEach((c) => c.send('go'));
  assert.deepEqual(heard, guests.map((_, i) => `j${i}:go`));
  guests[3].cut();
  assert.deepEqual(left, ['j3']);
});

test('un invité qui insiste n’entre qu’une fois', () => {
  const { page } = wifi();
  let entries = 0;
  let opened = 0;
  new LanPeer('hote', page()).on('connection', () => entries++);
  const guest = new LanPeer('j1', page());
  guest.connect('hote').on('open', () => opened++);
  guest.connect('hote').on('open', () => opened++);
  assert.equal(entries, 1);
  assert.ok(opened <= 1);
});

test('un code inconnu est signalé, et personne ne parle au nom d’un autre', () => {
  const { page } = wifi();
  const lost = new LanPeer('perdu', page());
  let error = '';
  lost.on('error', (e) => (error = e.type));
  lost.connect('inconnu');
  assert.equal(error, 'peer-unavailable');

  const got: unknown[] = [];
  const host = new LanPeer('hote', page());
  host.on('connection', (c) => c.on('data', (d: unknown) => got.push(d)));
  new LanPeer('j1', page()).connect('hote');
  const cheat = page();
  cheat.send('taxibe:lan', { k: 'data', from: 'j1', to: 'hote', data: 'triche' });
  cheat.send('taxibe:lan', null);
  assert.deepEqual(got, []);
});
