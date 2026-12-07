// Secours de la page publiée, quand deux joueurs ne peuvent pas se joindre directement (données mobiles,
// box fermée) : leurs messages passent par un serveur MQTT public, chiffrés avec le code de la partie.
// shortcut: serveur public de test, sans garantie de débit, prendre un relais TURN à soi si le jeu s'ouvre au grand public
import type { LanMsg } from './lan';

const BROKER = 'wss://broker.hivemq.com:8884/mqtt';
const PING_MS = 10_000;

type Bytes = Uint8Array<ArrayBuffer>;

const concat = (...parts: ArrayLike<number>[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const utf8 = (s: string): Bytes => new TextEncoder().encode(s);
/** Champ MQTT : longueur sur 2 octets, puis contenu */
const field = (b: Bytes) => concat([b.length >> 8, b.length & 255], b);

/** Paquet MQTT 3.1.1 : type, longueur sur 1 à 4 octets, contenu */
export function packet(type: number, ...body: ArrayLike<number>[]): Bytes {
  const content = concat(...body);
  const size: number[] = [];
  let n = content.length;
  do {
    size.push((n & 127) | (n > 127 ? 128 : 0));
    n >>= 7;
  } while (n);
  return concat([type], size, content);
}

/** Paquets complets du tampon ; `rest` attend la suite, car un message WebSocket peut en couper un en deux */
export function unpack(buf: Bytes): { packets: { type: number; body: Bytes }[]; rest: Bytes } {
  const packets: { type: number; body: Bytes }[] = [];
  for (;;) {
    let size = 0;
    let i = 0;
    do {
      if (++i >= buf.length) return { packets, rest: buf };
      size += (buf[i] & 127) << (7 * (i - 1));
    } while (buf[i] > 127);
    const end = i + 1 + size;
    if (buf.length < end) return { packets, rest: buf };
    packets.push({ type: buf[0], body: buf.subarray(i + 1, end) });
    buf = buf.subarray(end);
  }
}

/** Le serveur est public : le code de la partie donne la clé et une adresse d'où l'on ne peut pas le retrouver */
export async function roomSecret(room: string): Promise<{ topic: string; key: CryptoKey }> {
  const base = await crypto.subtle.importKey('raw', utf8(room), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: utf8('taxibe'), iterations: 100_000 }, base, 256)
  );
  return {
    topic: `taxibe/${Array.from(bits.subarray(16), (b) => b.toString(16).padStart(2, '0')).join('')}`,
    key: await crypto.subtle.importKey('raw', bits.slice(0, 16), 'AES-GCM', false, ['encrypt', 'decrypt'])
  };
}

export async function seal(key: CryptoKey, m: LanMsg): Promise<Bytes> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return concat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, utf8(JSON.stringify(m)))));
}

export async function unseal(key: CryptoKey, b: Bytes): Promise<LanMsg> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12));
  return JSON.parse(new TextDecoder().decode(plain));
}

/** Même rôle que `import.meta.hot` pour LanPeer. `room` : identifiant de l'hôte. */
export class RelayChannel {
  private room: string;
  private me: string;
  private secret: ReturnType<typeof roomSecret>;
  private receive: (m: LanMsg) => void = () => {};
  private ws: WebSocket | null = null;
  private over = false;
  /** Le même après une coupure : le serveur ferme l'ancienne liaison aussitôt, et son adieu n'arrive pas en retard */
  private client = utf8(`taxibe${Math.random().toString(36).slice(2, 14)}`);
  /** Chiffrer et déchiffrer sont asynchrones : une file garde l'ordre des messages */
  private queue: Promise<unknown> = Promise.resolve();
  /** Joueurs entendus, perdus eux aussi si la liaison tombe */
  private heard = new Set<string>();

  constructor(room: string, me: string) {
    this.room = room;
    this.me = me;
    this.secret = roomSecret(room);
  }

  on(_event: string, cb: (m: LanMsg) => void) {
    this.receive = cb;
  }

  off() {
    this.receive = () => {};
  }

  send(_event: string, m: LanMsg) {
    if (m.k === 'open') return void this.connect();
    this.then(async () => {
      const { topic, key } = await this.secret;
      const sealed = await seal(key, m);
      if (this.ws?.readyState === 1) this.ws.send(packet(0x30, field(utf8(`${topic}/${this.inbox(m.to)}`)), sealed));
    });
    if (m.k !== 'gone') return;
    this.over = true;
    this.then(() => this.ws?.close());
  }

  private then(job: () => unknown) {
    this.queue = this.queue.then(job).catch(() => {});
  }

  /** L'identifiant de l'hôte contient le code : il n'apparaît pas dans l'adresse */
  private inbox = (id?: string) => (id === undefined ? 'tous' : id === this.room ? 'hote' : id);

  private async connect() {
    const { topic, key } = await this.secret;
    // Message d'adieu, que le serveur envoie à notre place si la page se ferme ou perd le réseau
    const will = await seal(key, { k: 'gone', from: this.me });
    if (this.over) return;
    const ws = (this.ws = new WebSocket(BROKER, 'mqtt'));
    ws.binaryType = 'arraybuffer';
    let buf: Bytes = new Uint8Array(0);
    let seen = Date.now();
    const ping = setInterval(() => {
      if (Date.now() - seen > 2.5 * PING_MS) ws.close();
      else if (ws.readyState === 1) ws.send(packet(0xc0));
    }, PING_MS);
    ws.onopen = () =>
      ws.send(packet(0x10, field(utf8('MQTT')), [4, 6, 0, 30], field(this.client), field(utf8(`${topic}/tous`)), field(will)));
    ws.onmessage = (e) => {
      seen = Date.now();
      const { packets, rest } = unpack(concat(buf, new Uint8Array(e.data)));
      buf = rest;
      for (const { type, body } of packets) {
        if (type === 0x20 && body[1] === 0) {
          ws.send(packet(0x82, [0, 1], field(utf8(`${topic}/${this.inbox(this.me)}`)), [0], field(utf8(`${topic}/tous`)), [0]));
        } else if (type === 0x90) {
          this.receive({ k: 'open', from: this.me, to: this.me });
        } else if (type >> 4 === 3) {
          this.then(async () => {
            const m = await unseal(key, body.subarray(2 + (body[0] << 8) + body[1]));
            if (typeof m?.from !== 'string') return;
            this.heard.add(m.from);
            this.receive(m);
          });
        }
      }
    };
    ws.onclose = () => {
      clearInterval(ping);
      this.heard.forEach((from) => this.receive({ k: 'gone', from }));
      this.heard.clear();
      if (!this.over) setTimeout(() => this.connect(), 3000);
    };
  }
}
