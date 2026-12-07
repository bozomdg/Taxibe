// Règles des imprévus de la route : chocs, factures, renversements, police, carburant, partage à plusieurs. Ni Three.js ni affichage.

const GRAVITY = 9.81;
/** Décélération en glissade sur la route (m/s²) : tôle, corps */
const SLIDE = 6.5;
const BODY_SLIDE = 10;

/** Vitesses après un choc entre deux masses sur un même axe ; e : rebond (0 = tout s'écrase). */
export function impact(v1: number, m1: number, v2: number, m2: number, e = 0.2): [number, number] {
  const j = ((1 + e) * (v2 - v1)) / (1 / m1 + 1 / m2);
  return [v1 + j / m1, v2 - j / m2];
}

const slow = (v: number, by: number) => Math.sign(v) * Math.max(0, Math.abs(v) - by);

/** Voiture accidentée : elle glisse et tourne, reste immobile, puis se remet en route */
export interface Crash {
  vz: number;
  vx: number;
  yaw: number;
  spin: number;
  t: number;
}

/** Fait avancer l'accident ; vrai quand la voiture est de nouveau droite dans sa voie. */
export function stepCrash(car: { zPos: number; laneX: number; baseLaneX: number; dir: 1 | -1 }, c: Crash, dt: number): boolean {
  c.t += dt;
  const v = Math.hypot(c.vx, c.vz);
  const keep = v > 0 ? slow(v, SLIDE * dt) / v : 0;
  c.vx *= keep;
  c.vz *= keep;
  c.spin *= Math.exp(-2.2 * dt);
  car.zPos += c.vz * dt;
  car.laneX += c.vx * dt;
  c.yaw += c.spin * dt;
  if (Math.abs(car.laneX) > 6.4) {
    car.laneX = Math.sign(car.laneX) * 6.4;
    c.vx *= -0.3;
  }
  if (c.t < 5 || v > 0.2) return false;
  c.yaw = Math.atan2(Math.sin(c.yaw), Math.cos(c.yaw)) * Math.exp(-1.6 * dt);
  car.laneX += (car.baseLaneX - car.laneX) * Math.min(1, 1.4 * dt);
  car.zPos += car.dir * 1.5 * dt;
  return Math.abs(c.yaw) < 0.04 && Math.abs(car.baseLaneX - car.laneX) < 0.2;
}

/** Factures d'un choc : base + facteur × (km/h)², comme l'énergie du choc */
const BILLS = { person: [5000, 15], zebu: [20000, 20], car: [1000, 8] } as const;
export const bill = (victim: keyof typeof BILLS, kmh: number): number =>
  Math.round((BILLS[victim][0] + BILLS[victim][1] * kmh * kmh) / 500) * 500;

/** On paie l'autre véhicule si on roule à contresens, ou si on apporte au moins la moitié de la vitesse du choc. */
export const atFault = (ourSpeed: number, closing: number, wrongSide: boolean): boolean => wrongSide || ourSpeed >= closing / 2;

/** Piéton ou zébu (repère du monde) : debout, à terre, ou en train de revenir */
export interface Body {
  mass: number;
  state: 'up' | 'down' | 'back';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Bascule : 0 debout, π/2 couché */
  tilt: number;
  rest: number;
}

export const newBody = (mass: number): Body => ({ mass, state: 'up', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, tilt: 0, rest: 0 });

/** Renverse b avec un véhicule de masse m qui roule à (vx, vz) ; side : côté touché. Renvoie la part de vitesse gardée. */
export function knockDown(b: Body, vx: number, vz: number, m: number, side: number): number {
  const keep = m / (m + b.mass);
  const v = Math.hypot(vx, vz);
  b.state = 'down';
  b.rest = 0;
  b.vx = (vx * 1.15 + side * vz * 0.2) * keep;
  b.vz = (vz * 1.15 - side * vx * 0.2) * keep;
  b.vy = Math.min(4.5, 0.6 + v * 0.22) * keep;
  return keep;
}

/** Chute, glissade, quelques secondes à terre, puis retour à pied vers (homeX, homeZ). */
export function stepBody(b: Body, homeX: number, homeZ: number, ground: number, dt: number) {
  if (b.state === 'down') {
    b.vy -= GRAVITY * dt;
    b.y += b.vy * dt;
    b.x += b.vx * dt;
    b.z += b.vz * dt;
    b.tilt = Math.min(Math.PI / 2, b.tilt + 5 * dt);
    // 5 cm de marge : en descente, le sol se dérobe un peu à chaque image
    if (b.vy <= 0 && b.y <= ground + 0.05) {
      b.y = ground;
      b.vy = 0;
      const v = Math.hypot(b.vx, b.vz);
      const keep = v > 0 ? slow(v, BODY_SLIDE * dt) / v : 0;
      b.vx *= keep;
      b.vz *= keep;
      if (v < 0.1) b.rest += dt;
    }
    if (b.rest > 4) b.state = 'back';
    return;
  }
  b.y = ground;
  b.tilt = Math.max(0, b.tilt - 1.5 * dt);
  const dx = homeX - b.x;
  const dz = homeZ - b.z;
  const d = Math.hypot(dx, dz);
  if (b.state === 'up' || d < 0.1) {
    b.x = homeX;
    b.z = homeZ;
    if (b.tilt === 0) b.state = 'up';
  } else if (b.tilt === 0) {
    b.x += (dx / d) * Math.min(d, 2.2 * dt);
    b.z += (dz / d) * Math.min(d, 2.2 * dt);
  }
}

/** Ivresse (%) à partir de laquelle la police verbalise : une bière passe, pas deux */
export const DRUNK = 25;

/** Amende après une fouille. 0 : rien à reprocher, la police laisse repartir sans rien prendre. */
export const fine = (intoxication: number, wanted: boolean, fled: boolean): number =>
  (intoxication >= DRUNK ? 20000 : 0) + (wanted ? 15000 : 0) + (fled ? 30000 : 0);

export interface Chase {
  /** Secondes avant que la police abandonne */
  left: number;
  /** Secondes passées bloqué à côté de la police */
  pinned: number;
}

export const CHASE_SECONDS = 60;
export const newChase = (): Chase => ({ left: CHASE_SECONDS, pinned: 0 });

export function stepChase(c: Chase, distance: number, speed: number, policeStuck: boolean, dt: number): 'caught' | 'escaped' | null {
  c.left -= dt;
  c.pinned = Math.abs(speed) < 1.5 && distance < 16 && !policeStuck ? c.pinned + dt : 0;
  if (c.pinned > 2.5) return 'caught';
  return distance > 160 || c.left <= 0 ? 'escaped' : null;
}

/** Conduite de la police : elle remonte le taxibe, le double par le milieu, puis freine devant lui. rel > 0 : déjà devant. */
export function pursue(rel: number, speed: number, lane: number): { speed: number; lane: number } {
  const v = Math.max(0, speed);
  const beside = lane + (lane < 0 ? 2.9 : -2.9);
  if (rel < 6) return { speed: Math.min(27, v + (rel < -25 ? 9 : 5)), lane: beside };
  return { speed: rel < 18 ? Math.max(0, v - 5) : v * 0.5, lane };
}

/** À plusieurs, une voiture ou un piéton obéit au joueur le plus proche et les autres le suivent. Vrai si a passe avant b (d : distance). */
export const leads = (a: { id: string; d: number }, b: { id: string; d: number }): boolean => a.d < b.d || (a.d === b.d && a.id < b.id);

export const nearest = <T extends { id: string; z: number }>(players: T[], z: number): T =>
  players.reduce((best, p) => (leads({ id: p.id, d: Math.abs(p.z - z) }, { id: best.id, d: Math.abs(best.z - z) }) ? p : best));

/** Position reçue 10 fois par seconde, il y a `age` secondes : on avance à la vitesse annoncée en rattrapant l'écart en douceur. */
export function follow(shown: number, received: number, speed: number, age: number, dt: number): number {
  const want = received + speed * Math.min(age, 0.4);
  const next = shown + speed * dt;
  return Math.abs(want - next) > 20 ? want : next + (want - next) * (1 - Math.exp(-10 * dt));
}

/** Ariary par % de réservoir */
export const FUEL_PRICE = 60;
