// Partie sur le même Wi-Fi : le serveur `npm run dev` qui envoie la page relaie aussi les messages.
// PeerJS relie les appareils directement entre eux, ce que bloquent beaucoup de box, partages de
// connexion et pare-feu. LanPeer reprend de PeerJS les seules fonctions dont peerClient se sert.

const EVENT = 'taxibe:lan';

export interface LanMsg {
  k: 'open' | 'connect' | 'accept' | 'data' | 'close' | 'gone';
  from: string;
  to?: string;
  data?: unknown;
}

/** Côté jeu : `import.meta.hot` */
interface Channel {
  on(event: string, cb: (m: LanMsg) => void): void;
  off(event: string, cb: (m: LanMsg) => void): void;
  send(event: string, m: LanMsg): void;
}

/** Côté serveur : une page connectée */
interface Client {
  send(event: string, m: LanMsg): void;
}

/** À brancher sur le WebSocket de Vite. */
export function lanRelay(ws: Client & { on(event: string, cb: (m: LanMsg, client: Client) => void): void }) {
  const players = new Map<string, Client>();
  const leave = (client: Client) => {
    for (const [id, c] of players) {
      if (c !== client) continue;
      players.delete(id);
      ws.send(EVENT, { k: 'gone', from: id });
    }
  };
  ws.on('vite:client:disconnect', (_, client) => leave(client));
  ws.on(EVENT, (m, client) => {
    if (typeof m?.from !== 'string') return;
    if (m.k === 'gone') return leave(client);
    if (m.k === 'open') {
      if (players.has(m.from)) return;
      players.set(m.from, client);
      return client.send(EVENT, { k: 'open', from: m.from, to: m.from });
    }
    // Personne ne parle au nom d'un autre joueur
    if (players.get(m.from) !== client) return;
    const dest = players.get(String(m.to));
    if (dest) dest.send(EVENT, m);
    else client.send(EVENT, { k: 'gone', from: String(m.to), to: m.from });
  });
}

type Handler = (arg?: any) => void;

class Emitter {
  private handlers: Record<string, Handler[]> = {};
  on(event: string, fn: Handler) {
    (this.handlers[event] ??= []).push(fn);
  }
  once(event: string, fn: Handler) {
    let done = false;
    this.on(event, (arg) => {
      if (!done) fn(arg);
      done = true;
    });
  }
  emit(event: string, arg?: unknown) {
    this.handlers[event]?.forEach((fn) => fn(arg));
  }
}

class LanConnection extends Emitter {
  open = false;
  peer: string;
  private post: (k: LanMsg['k'], data?: unknown) => void;
  constructor(peer: string, post: LanConnection['post']) {
    super();
    this.peer = peer;
    this.post = post;
  }
  send(data: unknown) {
    this.post('data', data);
  }
  close() {
    if (this.open) this.post('close');
    this.open = false;
  }
}

export class LanPeer extends Emitter {
  private id: string;
  private channel: Channel;
  private conns = new Map<string, LanConnection>();

  constructor(id: string, channel: Channel) {
    super();
    this.id = id;
    this.channel = channel;
    channel.on(EVENT, this.receive);
    channel.send(EVENT, { k: 'open', from: id });
  }

  connect(to: string) {
    const conn = this.link(to);
    this.channel.send(EVENT, { k: 'connect', from: this.id, to });
    return conn;
  }

  destroy() {
    this.channel.off(EVENT, this.receive);
    this.channel.send(EVENT, { k: 'gone', from: this.id });
  }

  private link(to: string) {
    const conn = new LanConnection(to, (k, data) => {
      if (k === 'close') this.conns.delete(to);
      this.channel.send(EVENT, { k, from: this.id, to, data });
    });
    this.conns.set(to, conn);
    return conn;
  }

  private receive = (m: LanMsg) => {
    if (m.k !== 'gone' && m.to !== this.id) return;
    if (m.k === 'open') return this.emit('open', this.id);
    if (m.k === 'connect') {
      // Un invité qui insiste (réponse lente ou perdue) garde sa liaison
      if (!this.conns.has(m.from)) {
        const incoming = this.link(m.from);
        incoming.open = true;
        this.emit('connection', incoming);
      }
      return this.channel.send(EVENT, { k: 'accept', from: this.id, to: m.from });
    }
    const conn = this.conns.get(m.from);
    if (!conn) return;
    if (m.k === 'data') return conn.emit('data', m.data);
    if (m.k === 'accept') {
      if (conn.open) return;
      conn.open = true;
      return conn.emit('open');
    }
    // 'close' ou 'gone' : parti, ou jamais trouvé si la liaison n'était pas encore ouverte
    this.conns.delete(m.from);
    if (!conn.open) return this.emit('error', { type: 'peer-unavailable' });
    conn.open = false;
    conn.emit('close');
  };
}
