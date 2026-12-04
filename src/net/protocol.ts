// =====================================================================
// Taxibe Multiplayer — Wire Protocol
// =====================================================================
// Host-authoritative, star topology over WebRTC (PeerJS DataChannel).
// All messages are small JSON objects with a `t` type tag so we can
// version the protocol later without breaking clients.
//
// Trust model:
//  - The host player owns the shared game state (selected line, lobby,
//    start signal). Clients request changes; host validates and
//    rebroadcasts.
//  - Each player owns their own vehicle snapshot (position, speed,
//    horn). This is standard for cooperative driving games.
//  - Chat and horn events are rate-limited on the host side.
//
// Wire version. Bump when breaking changes land so we can refuse old
// clients cleanly instead of showing weird behavior.
export const PROTOCOL_VERSION = 1;

/** Short, human-readable room code derived from the host peer ID. */
export const ROOM_CODE_LEN = 6;

/** Hard cap on players per room (host + 7). */
export const MAX_PLAYERS = 8;

/** Snapshot send rate (Hz). Lower = less bandwidth, more interpolation. */
export const SNAPSHOT_HZ = 10;

/** Max chat/horn events per second per player before host drops them. */
export const EVENT_RATE_LIMIT_PER_SEC = 4;

export interface PlayerSnapshot {
  /** Stable player id (peer id). */
  id: string;
  /** Distance along the active route, meters. */
  z: number;
  /** Lateral lane offset, meters. */
  laneOffset: number;
  /** World yaw (radians) — already absolute so clients don't need the road. */
  yaw: number;
  /** Signed forward velocity, m/s. */
  vForward: number;
  /** 1 = aller, -1 = retour. */
  routeDir: 1 | -1;
  /** Is the player visibly braking (brake lights on)? */
  braking: boolean;
  /** Steering angle for front wheels rendering. */
  steerAngle: number;
  /** Monotonic wall-clock ms, used for interpolation / staleness. */
  tSent: number;
}

export interface PlayerProfile {
  id: string;
  name: string;
  vehicleId: string;
  color: string;
  isHost: boolean;
  joinedAt: number;
}

export type LobbyPhase = 'lobby' | 'playing';

export interface LobbyState {
  phase: LobbyPhase;
  lineId: string;
  hostId: string;
  players: PlayerProfile[];
}

// ---------------------------------------------------------------------
// Client → Host messages
// ---------------------------------------------------------------------
export interface MsgHello {
  t: 'hello';
  v: number;
  name: string;
  vehicleId: string;
  color: string;
}

export interface MsgState {
  t: 'state';
  s: PlayerSnapshot;
}

export interface MsgHorn {
  t: 'horn';
  from: string;
}

export interface MsgChat {
  t: 'chat';
  from: string;
  msg: string;
}

export interface MsgChangeVehicle {
  t: 'set-vehicle';
  vehicleId: string;
}

// ---------------------------------------------------------------------
// Host → Client messages
// ---------------------------------------------------------------------
export interface MsgWelcome {
  t: 'welcome';
  v: number;
  youAre: string;
  lobby: LobbyState;
}

export interface MsgReject {
  t: 'reject';
  reason: 'version' | 'full' | 'playing' | 'bad-name';
}

export interface MsgLobby {
  t: 'lobby';
  lobby: LobbyState;
}

export interface MsgStart {
  t: 'start';
  lineId: string;
  /** Server-ish wall clock for interpolation base. */
  serverTime: number;
}

export interface MsgSnapshots {
  t: 'snaps';
  snaps: PlayerSnapshot[];
  serverTime: number;
}

export interface MsgPeerLeft {
  t: 'left';
  id: string;
}

export interface MsgHornBroadcast {
  t: 'horn-b';
  from: string;
}

export interface MsgChatBroadcast {
  t: 'chat-b';
  from: string;
  name: string;
  msg: string;
  serverTime: number;
}

export type ClientMsg =
  | MsgHello
  | MsgState
  | MsgHorn
  | MsgChat
  | MsgChangeVehicle;

export type HostMsg =
  | MsgWelcome
  | MsgReject
  | MsgLobby
  | MsgStart
  | MsgSnapshots
  | MsgPeerLeft
  | MsgHornBroadcast
  | MsgChatBroadcast;

export type AnyMsg = ClientMsg | HostMsg;

// ---------------------------------------------------------------------
// Room code helpers
// ---------------------------------------------------------------------
/**
 * Generate a peer ID whose last ROOM_CODE_LEN characters are an
 * unambiguous base-32 room code. We prefix with `taxibe-` so our IDs
 * don't collide with other apps using the public broker.
 */
export function generateHostPeerId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
  let code = '';
  const buf = new Uint8Array(ROOM_CODE_LEN);
  crypto.getRandomValues(buf);
  for (let i = 0; i < ROOM_CODE_LEN; i++) {
    code += alphabet[buf[i] % alphabet.length];
  }
  return `taxibe-${code}`;
}

export function peerIdFromRoomCode(code: string): string {
  return `taxibe-${code.trim().toUpperCase()}`;
}

export function roomCodeFromPeerId(id: string): string {
  return id.replace(/^taxibe-/, '').toUpperCase();
}

export function isValidRoomCode(code: string): boolean {
  return /^[A-HJ-NP-Z2-9]{6}$/i.test(code.trim());
}

/** Sanitize a player-chosen name. */
export function sanitizeName(raw: string): string {
  return raw.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16);
}

/** Deterministic pleasant color from a player id. */
export function colorForId(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  return `hsl(${hue} 70% 55%)`;
}
