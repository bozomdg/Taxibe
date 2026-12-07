// =====================================================================
// Taxibe Multiplayer — Peer Client
// =====================================================================
// Thin wrapper over PeerJS that exposes a session-level API to the rest
// of the app. Two roles:
//   - host: opens a stable peer id, accepts incoming connections,
//           owns the authoritative lobby + snapshot fanout.
//   - client: connects to the host's peer id and relays input.
//
// We intentionally keep physics on each client (standard for arcade
// driving multiplayer). The host still validates: line selection,
// player count, rate limits, and vehicle choices.

import Peer, { DataConnection, PeerOptions } from 'peerjs';
import { LanPeer } from './lan';
import { RelayChannel } from './relay';
import {
  AnyMsg,
  ClientMsg,
  EVENT_RATE_LIMIT_PER_SEC,
  HostMsg,
  LobbyState,
  LocalSnapshot,
  MAX_PLAYERS,
  MsgChatBroadcast,
  MsgHornBroadcast,
  MsgSnapshots,
  MsgStart,
  MsgWelcome,
  PROTOCOL_VERSION,
  PlayerProfile,
  PlayerSnapshot,
  SNAPSHOT_HZ,
  colorForId,
  generateHostPeerId,
  peerIdFromRoomCode,
  readSnapshot,
  roomCodeFromPeerId,
  sanitizeName
} from './protocol';

export type SessionRole = 'host' | 'client';
export type SessionPhase = 'idle' | 'connecting' | 'lobby' | 'playing' | 'error';

export interface SessionState {
  role: SessionRole | null;
  phase: SessionPhase;
  myId: string | null;
  roomCode: string | null;
  error: string | null;
  lobby: LobbyState | null;
  /** Latest snapshot per remote player id. */
  remoteSnapshots: Record<string, PlayerSnapshot>;
  /** Peer RTT estimate (ms), hosted side only shows aggregate. */
  rttMs: number | null;
  chat: { from: string; name: string; msg: string; t: number }[];
}

export type SessionListener = (s: SessionState) => void;

const INITIAL_STATE: SessionState = {
  role: null,
  phase: 'idle',
  myId: null,
  roomCode: null,
  error: null,
  lobby: null,
  remoteSnapshots: {},
  rttMs: null,
  chat: []
};

const CHAT_HISTORY_LIMIT = 40;

/**
 * Explicit PeerJS config:
 *  - Use the public broker but with retries and a more generous ICE pool.
 *  - Provide known-good STUN servers so ICE candidate gathering works even
 *    when the broker's default ICE config is stripped.
 *  - `debug: 2` while developing so you see "connected to broker", "data
 *    channel open" etc. in the browser console (F12). Set to 0 for a
 *    silent production build.
 */
const PEER_OPTIONS: PeerOptions = {
  debug: 2,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' }
    ]
  }
};

/** Page servie par `npm run dev` : ce serveur relaie la partie. Page publiée : liaison directe par PeerJS. */
const createPeer = (id: string): Peer =>
  import.meta.hot ? (new LanPeer(id, import.meta.hot) as unknown as Peer) : new Peer(id, PEER_OPTIONS);

/** Page publiée : secours quand la liaison directe échoue, voir relay.ts */
const createRelay = (hostId: string, id: string): Peer => new LanPeer(id, new RelayChannel(hostId, id)) as unknown as Peer;

/** Au-delà, la liaison directe n'aboutira plus : on passe au relais */
const DIRECT_MS = 7000;
/** Un invité insiste le temps que l'hôte revienne de l'appli où il vient d'envoyer le lien */
const JOIN_MS = 30000;

/** Téléphone éteint ou réseau perdu : WebRTC signale la coupure mais ne ferme jamais la liaison. On la ferme après 15 s. */
const closeWhenLost = (conn: DataConnection) => {
  let timer = 0;
  conn.on('iceStateChanged', (state) => {
    window.clearTimeout(timer);
    if (state === 'disconnected') timer = window.setTimeout(() => conn.close(), 15000);
  });
};

/** One place to log everything the net layer does. */
function netLog(...args: unknown[]): void {

  console.log('%c[taxibe-net]', 'color:#F4A236;font-weight:bold', ...args);
}

export class PeerClient {
  private peer: Peer | null = null;
  /** Second way in, for guests who can't reach the host directly. */
  private relay: Peer | null = null;
  private state: SessionState = { ...INITIAL_STATE };
  private listeners = new Set<SessionListener>();

  /** Role-dependent handles. */
  private hostConn: DataConnection | null = null; // client-side only
  private clientConns = new Map<string, DataConnection>(); // host-side only

  /** Host-side: profiles keyed by peer id (including host itself). */
  private profiles = new Map<string, PlayerProfile>();

  /** Host-side rate-limit tokens per client. */
  private eventBuckets = new Map<string, { tokens: number; lastRefill: number }>();

  /** Snapshot throttling. */
  private lastSnapshotSent = 0;
  private pendingLocalSnapshot: PlayerSnapshot | null = null;
  private latestHostSnapshotBatch: Record<string, PlayerSnapshot> = {};
  private snapshotTimer: number | null = null;

  /** Avance (ou retard) de l'horloge de l'hôte sur la nôtre (ms) ; null : c'est la nôtre qui compte */
  private clockOffset: number | null = null;
  /** Heure de l'hôte, la même pour tous les joueurs */
  now = (): number => Date.now() + (this.clockOffset ?? 0);

  // (Local profile is kept on the Peer connection only; no field needed here.)

  // ------------------------------------------------------------------
  // Public API
  // ------------------------------------------------------------------
  subscribe(fn: SessionListener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  getState(): SessionState {
    return this.state;
  }

  async host(opts: { name: string; vehicleId: string; lineId: string }): Promise<void> {
    this.teardown();
    const name = sanitizeName(opts.name) || 'Chauffeur';
    const hostId = generateHostPeerId();

    this.update({
      role: 'host',
      phase: 'connecting',
      myId: hostId,
      roomCode: roomCodeFromPeerId(hostId),
      error: null,
      lobby: null,
      remoteSnapshots: {},
      rttMs: null,
      chat: []
    });

    try {
      netLog('host: opening peer id', hostId);
      const peer = (this.peer = createPeer(hostId));
      const relay = (this.relay = import.meta.hot ? null : createRelay(hostId, hostId));
      const relayOpen = relay ? this.waitForOpen(relay) : Promise.reject(new Error('Serveur de jeu injoignable.'));
      relayOpen.catch(() => {});
      await this.waitForOpen(peer).catch(() => relayOpen);
      if (this.peer !== peer) return;
      netLog('host: broker open, waiting for peers');

      // Register the host itself as a player.
      const hostProfile: PlayerProfile = {
        id: hostId,
        name,
        vehicleId: opts.vehicleId,
        color: colorForId(hostId),
        isHost: true,
        joinedAt: Date.now()
      };
      this.profiles.set(hostId, hostProfile);

      this.update({
        phase: 'lobby',
        lobby: {
          phase: 'lobby',
          lineId: opts.lineId,
          hostId,
          players: [hostProfile]
        }
      });

      for (const p of [peer, relay]) p?.on('connection', (conn) => this.onIncomingConnection(conn));
      // Annuaire perdu (écran éteint, autre appli pour envoyer le lien) : on s'y réinscrit avec le même code
      const signUp = () => window.setTimeout(() => this.peer === peer && peer.disconnected && !peer.destroyed && peer.reconnect(), 2000);
      peer.on('disconnected', signUp);
      if (peer.disconnected) signUp();
      this.startSnapshotLoop();
    } catch (err) {
      this.update({ phase: 'error', error: String((err as Error).message || err) });
      this.teardown();
    }
  }

  async join(opts: { name: string; vehicleId: string; roomCode: string }): Promise<void> {
    this.teardown();
    const name = sanitizeName(opts.name) || 'Chauffeur';
    const hostId = peerIdFromRoomCode(opts.roomCode);
    const myId = generateHostPeerId();

    this.update({
      role: 'client',
      phase: 'connecting',
      myId,
      roomCode: opts.roomCode.toUpperCase(),
      error: null,
      lobby: null,
      remoteSnapshots: {},
      rttMs: null,
      chat: []
    });

    const waiting = () => this.state.myId === myId && this.state.phase === 'connecting';

    const greet = (conn: DataConnection) => {
      this.hostConn = conn;
      closeWhenLost(conn);
      // Une tentative abandonnée se ferme après coup : elle ne compte plus
      const lost = (why: string) => {
        netLog('join: data channel lost', why);
        if (this.hostConn !== conn || useRelay()) return;
        const { phase, lobby } = this.state;
        this.onHostDisconnected(why);
        // Au salon, l'hôte est souvent parti envoyer le lien dans une autre appli : on l'attend, avec le taxibe choisi
        const me = lobby?.players.find((p) => p.id === myId);
        if (phase === 'lobby') void this.join({ ...opts, vehicleId: me?.vehicleId ?? opts.vehicleId });
      };
      conn.on('open', () => {
        netLog('join: data channel open → hello');
        this.sendToHost({
          t: 'hello',
          v: PROTOCOL_VERSION,
          name,
          vehicleId: opts.vehicleId,
          color: colorForId(myId)
        });
      });
      conn.on('data', (data) => this.hostConn === conn && this.onMessageFromHost(data as AnyMsg));
      conn.on('close', () => lost('closed'));
      conn.on('error', (err) => lost(String(err?.message || err)));
    };

    netLog('join:', myId, '→ connecting to', opts.roomCode);
    const peer = (this.peer = createPeer(myId));
    peer.once('open', () => greet(peer.connect(hostId, { reliable: true, metadata: { v: PROTOCOL_VERSION } })));
    // Ouvert d'avance, il est prêt si la liaison directe échoue ; refermé dès l'entrée sinon
    const relay = (this.relay = import.meta.hot ? null : createRelay(hostId, myId));
    relay?.on('error', (err) => this.peer === relay && this.onPeerError(err));

    /** Liaison directe impossible (données mobiles, box fermée, hôte absent un instant) : relais. Faux si ce n'est plus le moment. */
    const useRelay = (): boolean => {
      if (!relay || this.peer !== peer || !waiting()) return false;
      netLog('join: no direct link → relay');
      this.peer = relay;
      this.relay = null;
      this.hostConn = null;
      peer.destroy();
      const knock = () => {
        if (this.peer !== relay || !waiting() || this.hostConn?.open) return;
        greet(relay.connect(hostId));
        window.setTimeout(knock, 1500);
      };
      knock();
      return true;
    };
    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      if (!useRelay()) this.onPeerError(err);
      else if (err.type === 'peer-unavailable') this.update({ error: 'Partie introuvable pour l’instant, nouvel essai…' });
    });
    window.setTimeout(() => !this.hostConn?.open && useRelay(), DIRECT_MS);
    window.setTimeout(() => {
      if (!waiting()) return;
      this.update({ phase: 'error', error: 'L’hôte ne répond pas : code faux ou partie fermée.' });
      this.teardown();
    }, JOIN_MS);
    this.startSnapshotLoop();
  }

  /** Host-only: set the active line (before start). */
  setLine(lineId: string): void {
    if (this.state.role !== 'host' || !this.state.lobby) return;
    if (this.state.lobby.phase !== 'lobby') return;
    this.updateLobby({ lineId });
  }

  /** Host-only: start the match. */
  startGame(): void {
    if (this.state.role !== 'host' || !this.state.lobby) return;
    if (this.state.lobby.phase !== 'lobby') return;
    const msg: MsgStart = {
      t: 'start',
      lineId: this.state.lobby.lineId,
      serverTime: Date.now()
    };
    this.updateLobby({ phase: 'playing' });
    this.broadcastHost(msg);
    this.update({ phase: 'playing' });
  }

  /** Change local vehicle (host or client). */
  setVehicle(vehicleId: string): void {
    if (this.state.role === 'host') {
      const me = this.profiles.get(this.state.myId!);
      if (me) {
        me.vehicleId = vehicleId;
        this.rebuildHostLobby();
      }
    } else {
      this.sendToHost({ t: 'set-vehicle', vehicleId });
    }
  }

  /** Called every physics tick with the latest local vehicle state. */
  pushLocalSnapshot(snap: LocalSnapshot): void {
    if (!this.state.myId) return;
    this.pendingLocalSnapshot = {
      ...snap,
      id: this.state.myId,
      tSent: Date.now()
    };
  }

  /** Broadcast horn event to all peers. */
  sendHorn(): void {
    if (!this.state.myId) return;
    if (this.state.role === 'host') {
      this.broadcastHost({ t: 'horn-b', from: this.state.myId });
    } else {
      this.sendToHost({ t: 'horn', from: this.state.myId });
    }
  }

  /** Broadcast chat line. */
  sendChat(msg: string): void {
    const cleaned = msg.trim().slice(0, 160);
    if (!cleaned || !this.state.myId) return;
    if (this.state.role === 'host') {
      this.hostHandleChat(this.state.myId, cleaned);
    } else {
      this.sendToHost({ t: 'chat', from: this.state.myId, msg: cleaned });
    }
  }

  /** Register a one-shot listener for horn events from remote players. */
  onRemoteHorn(cb: (fromId: string) => void): () => void {
    this.hornListeners.add(cb);
    return () => this.hornListeners.delete(cb);
  }
  private hornListeners = new Set<(fromId: string) => void>();

  /** Fully tear down the session and return to idle. */
  leave(): void {
    this.teardown();
    this.update({ ...INITIAL_STATE });
  }

  // ------------------------------------------------------------------
  // Host-side logic
  // ------------------------------------------------------------------
  private onIncomingConnection(conn: DataConnection): void {
    netLog('host: incoming connection from', conn.peer);
    closeWhenLost(conn);
    // Attach listeners immediately — PeerJS buffers data until 'open' but
    // we don't want to miss 'error' / 'close' during the handshake.
    conn.on('data', (data) => this.onMessageFromClient(conn, data as AnyMsg));
    conn.on('close', () => { netLog('host: peer closed', conn.peer); this.onClientDisconnected(conn); });
    conn.on('error', (err) => { netLog('host: peer error', conn.peer, err); this.onClientDisconnected(conn); });
    conn.on('open', () => netLog('host: data channel open with', conn.peer));
  }

  private onMessageFromClient(conn: DataConnection, msg: AnyMsg): void {
    if (!msg || typeof (msg as AnyMsg).t !== 'string') return;
    const m = msg as ClientMsg;
    switch (m.t) {
      case 'hello':
        this.hostHandleHello(conn, m.v, m.name, m.vehicleId, m.color);
        return;
      case 'state':
        this.hostHandleState(conn.peer, m.s);
        return;
      case 'horn':
        if (!this.hostConsumeToken(conn.peer)) return;
        this.broadcastHost({ t: 'horn-b', from: conn.peer });
        this.hornListeners.forEach((cb) => cb(conn.peer));
        return;
      case 'chat':
        if (!this.hostConsumeToken(conn.peer)) return;
        this.hostHandleChat(conn.peer, m.msg);
        return;
      case 'set-vehicle':
        {
          const p = this.profiles.get(conn.peer);
          if (p) {
            p.vehicleId = String(m.vehicleId).slice(0, 48);
            this.rebuildHostLobby();
          }
        }
        return;
    }
  }

  private hostHandleHello(conn: DataConnection, v: number, name: string, vehicleId: string, _color: string): void {
    if (v !== PROTOCOL_VERSION) {
      this.sendTo(conn, { t: 'reject', reason: 'version' });
      setTimeout(() => conn.close(), 50);
      return;
    }
    if (this.profiles.size >= MAX_PLAYERS) {
      this.sendTo(conn, { t: 'reject', reason: 'full' });
      setTimeout(() => conn.close(), 50);
      return;
    }
    const cleanName = sanitizeName(name) || `Pilote-${conn.peer.slice(-4)}`;
    const profile: PlayerProfile = {
      id: conn.peer,
      name: cleanName,
      vehicleId: String(vehicleId).slice(0, 48),
      color: colorForId(conn.peer),
      isHost: false,
      joinedAt: Date.now()
    };
    this.profiles.set(conn.peer, profile);
    this.clientConns.set(conn.peer, conn);
    this.eventBuckets.set(conn.peer, {
      tokens: EVENT_RATE_LIMIT_PER_SEC,
      lastRefill: Date.now()
    });

    const lobby = this.rebuildHostLobby();

    const welcome: MsgWelcome = {
      t: 'welcome',
      v: PROTOCOL_VERSION,
      youAre: conn.peer,
      lobby
    };
    this.sendTo(conn, welcome);
  }

  private hostHandleState(fromId: string, raw: PlayerSnapshot): void {
    // Rewrite the id so a malicious client can't claim another slot.
    const snap = this.profiles.has(fromId) ? readSnapshot(raw, fromId) : null;
    if (!snap) return;
    this.latestHostSnapshotBatch[fromId] = snap;
    this.state.remoteSnapshots[fromId] = snap;
    this.notify();
  }

  private hostHandleChat(fromId: string, msg: string): void {
    const profile = this.profiles.get(fromId);
    if (!profile) return;
    const broadcast: MsgChatBroadcast = {
      t: 'chat-b',
      from: fromId,
      name: profile.name,
      msg,
      serverTime: Date.now()
    };
    this.broadcastHost(broadcast);
    this.appendChat(fromId, profile.name, msg, broadcast.serverTime);
  }

  private hostConsumeToken(peerId: string): boolean {
    const b = this.eventBuckets.get(peerId);
    if (!b) return false;
    const now = Date.now();
    const elapsed = (now - b.lastRefill) / 1000;
    b.tokens = Math.min(EVENT_RATE_LIMIT_PER_SEC, b.tokens + elapsed * EVENT_RATE_LIMIT_PER_SEC);
    b.lastRefill = now;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return true;
    }
    return false;
  }

  private onClientDisconnected(conn: DataConnection): void {
    const peerId = conn.peer;
    // Sa tentative directe se ferme alors qu'il joue par le relais : il reste
    if (this.clientConns.get(peerId) !== conn) return;
    this.profiles.delete(peerId);
    this.clientConns.delete(peerId);
    this.eventBuckets.delete(peerId);
    delete this.latestHostSnapshotBatch[peerId];
    delete this.state.remoteSnapshots[peerId];
    this.rebuildHostLobby();
    this.broadcastHost({ t: 'left', id: peerId });
  }

  /** Reassemble the LobbyState from our profiles map and publish it. */
  private rebuildHostLobby(): LobbyState {
    const prev = this.state.lobby;
    const lobby: LobbyState = {
      phase: prev?.phase ?? 'lobby',
      lineId: prev?.lineId ?? 'ligne-119',
      hostId: this.state.myId!,
      players: Array.from(this.profiles.values()).sort((a, b) => a.joinedAt - b.joinedAt)
    };
    this.update({ lobby });
    this.broadcastHost({ t: 'lobby', lobby });
    return lobby;
  }

  private updateLobby(patch: Partial<LobbyState>): void {
    if (!this.state.lobby) return;
    const lobby: LobbyState = { ...this.state.lobby, ...patch };
    this.update({ lobby });
    this.broadcastHost({ t: 'lobby', lobby });
  }

  // ------------------------------------------------------------------
  // Client-side logic
  // ------------------------------------------------------------------
  private onMessageFromHost(msg: AnyMsg): void {
    if (!msg || typeof (msg as AnyMsg).t !== 'string') return;
    const m = msg as HostMsg;
    switch (m.t) {
      case 'welcome':
        this.relay?.destroy();
        this.relay = null;
        // Partie déjà lancée : on y entre tout de suite
        this.update({ phase: m.lobby.phase, lobby: m.lobby, error: null });
        return;
      case 'reject':
        this.update({ phase: 'error', error: this.rejectReason(m.reason) });
        this.teardown();
        return;
      case 'lobby':
        this.update({ lobby: m.lobby });
        return;
      case 'start':
        this.update({ phase: 'playing', lobby: this.state.lobby ? { ...this.state.lobby, phase: 'playing', lineId: m.lineId } : null });
        return;
      case 'snaps':
        // Le message le moins retardé par le réseau donne l'heure la plus juste
        this.clockOffset = Math.max(this.clockOffset ?? -Infinity, m.serverTime - Date.now());
        this.applyRemoteSnapshots(m.snaps);
        return;
      case 'left':
        {
          const next = { ...this.state.remoteSnapshots };
          delete next[m.id];
          this.update({ remoteSnapshots: next });
        }
        return;
      case 'horn-b':
        if (m.from !== this.state.myId) this.hornListeners.forEach((cb) => cb(m.from));
        return;
      case 'chat-b':
        this.appendChat(m.from, m.name, m.msg, m.serverTime);
        return;
    }
  }

  private applyRemoteSnapshots(snaps: PlayerSnapshot[]): void {
    const next = { ...this.state.remoteSnapshots };
    for (const raw of snaps) {
      const s = readSnapshot(raw, String(raw?.id));
      if (s && s.id !== this.state.myId) next[s.id] = s;
    }
    this.update({ remoteSnapshots: next });
  }

  private onHostDisconnected(reason: string): void {
    if (this.state.phase === 'idle') return;
    this.update({ phase: 'error', error: `Hôte déconnecté (${reason})` });
    this.teardown();
  }

  // ------------------------------------------------------------------
  // Snapshot fanout loop
  // ------------------------------------------------------------------
  private startSnapshotLoop(): void {
    if (this.snapshotTimer !== null) return;
    const intervalMs = Math.floor(1000 / SNAPSHOT_HZ);
    this.snapshotTimer = window.setInterval(() => this.tickSnapshots(), intervalMs);
  }

  private tickSnapshots(): void {
    const now = Date.now();
    if (now - this.lastSnapshotSent < 1000 / SNAPSHOT_HZ - 5) return;
    this.lastSnapshotSent = now;

    const local = this.pendingLocalSnapshot;

    if (this.state.role === 'host') {
      if (local) {
        this.latestHostSnapshotBatch[local.id] = local;
      }
      const snaps = Object.values(this.latestHostSnapshotBatch);
      if (snaps.length === 0) return;
      const batch: MsgSnapshots = { t: 'snaps', snaps, serverTime: now };
      this.broadcastHost(batch);
    } else if (this.state.role === 'client' && this.hostConn && this.hostConn.open) {
      if (local) {
        this.sendToHost({ t: 'state', s: local });
      }
    }
  }

  // ------------------------------------------------------------------
  // Chat / horn helpers
  // ------------------------------------------------------------------
  private appendChat(from: string, name: string, msg: string, t: number): void {
    const chat = [...this.state.chat, { from, name, msg, t }];
    if (chat.length > CHAT_HISTORY_LIMIT) chat.splice(0, chat.length - CHAT_HISTORY_LIMIT);
    this.update({ chat });
  }

  // ------------------------------------------------------------------
  // Low-level sending
  // ------------------------------------------------------------------
  private sendToHost(msg: ClientMsg): void {
    const conn = this.hostConn;
    if (!conn || !conn.open) return;
    try {
      conn.send(msg);
    } catch {
      /* ignore transient channel errors */
    }
  }

  private sendTo(conn: DataConnection, msg: HostMsg): void {
    if (!conn.open) return;
    try {
      conn.send(msg);
    } catch {
      /* ignore */
    }
  }

  private broadcastHost(msg: HostMsg | MsgHornBroadcast | MsgChatBroadcast | MsgSnapshots): void {
    this.clientConns.forEach((conn) => {
      if (!conn.open) return;
      try {
        conn.send(msg);
      } catch {
        /* ignore */
      }
    });
    // Host also plays its own horn/chat locally (already handled upstream).
    if ((msg as HostMsg).t === 'snaps') {
      // Host keeps its own view in sync with the latest batch.
      const snaps = (msg as MsgSnapshots).snaps;
      const next: Record<string, PlayerSnapshot> = {};
      for (const s of snaps) if (s.id !== this.state.myId) next[s.id] = s;
      this.update({ remoteSnapshots: next });
    }
  }

  // ------------------------------------------------------------------
  // Peer boilerplate
  // ------------------------------------------------------------------
  private waitForOpen(peer: Peer): Promise<string> {
    return new Promise((resolve, reject) => {
      const to = window.setTimeout(() => reject(new Error('Serveur de jeu injoignable.')), 15000);
      peer.once('open', (id: string) => {
        window.clearTimeout(to);
        resolve(id);
      });
      peer.once('error', (err: Error) => {
        window.clearTimeout(to);
        reject(err);
      });
    });
  }

  /** Échec d'une arrivée. Une fois entré, perdre l'annuaire ne gêne pas : les joueurs sont reliés sans lui. */
  private onPeerError(err: { type?: string; message?: string }): void {
    netLog('peer error', err);
    if (this.state.phase !== 'connecting') return;
    this.update({
      phase: 'error',
      error: err.type === 'peer-unavailable' ? 'Code de session introuvable.' : err.message || err.type || 'Erreur de connexion.'
    });
    this.teardown();
  }

  private rejectReason(r: string): string {
    switch (r) {
      case 'version': return 'Versions de protocole incompatibles.';
      case 'full': return 'La partie est pleine.';
      default: return 'Connexion refusée.';
    }
  }

  private teardown(): void {
    if (this.snapshotTimer !== null) {
      window.clearInterval(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    // Oubliée avant d'être fermée : sa fermeture ne doit pas relancer une arrivée
    const conn = this.hostConn;
    this.hostConn = null;
    conn?.close();
    this.clientConns.forEach((c) => c.close());
    this.clientConns.clear();
    this.profiles.clear();
    this.eventBuckets.clear();
    this.latestHostSnapshotBatch = {};
    this.pendingLocalSnapshot = null;
    this.clockOffset = null;
    const open = [this.peer, this.relay];
    this.peer = this.relay = null;
    try {
      open.forEach((p) => p?.destroy());
    } catch {
      /* ignore */
    }
  }

  // ------------------------------------------------------------------
  // Internal state plumbing
  // ------------------------------------------------------------------
  private update(patch: Partial<SessionState>): void {
    this.state = { ...this.state, ...patch };
    this.notify();
  }

  private notify(): void {
    this.listeners.forEach((fn) => fn(this.state));
  }
}

// Shared singleton — the whole app uses one peer connection at a time.
export const peerClient = new PeerClient();
