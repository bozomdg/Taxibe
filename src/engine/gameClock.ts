/**
 * Horloge du jeu et lumière du jour, façon My Summer Car : le temps passe en continu
 * (1 h de jeu = 5 min réelles), la nuit tombe, et dormir fait sauter des heures.
 * Logique pure (aucune dépendance à three.js) : testée par tools/dayCheck.ts.
 */

export const CLOCK = {
  /** secondes réelles par heure de jeu (1 h = 5 min) */
  realSecondsPerHour: 300,
  /** heure de départ d'une nouvelle partie, selon la lumière choisie au menu */
  startHour: { golden: 17.5, midday: 12 },
  /** la nuit (la fatigue monte plus vite) : de 19 h à 6 h */
  nightFrom: 19,
  nightTo: 6
} as const;

export interface GameClock {
  /** 1 = premier jour de la partie */
  day: number;
  /** 0 ≤ hour < 24 */
  hour: number;
}

export const newClock = (hour: number, day = 1): GameClock => ({ day, hour });

/** Avance l'horloge de `hours` heures de jeu (le jour change à minuit). */
export function addHours(c: GameClock, hours: number): void {
  const t = c.hour + hours;
  const days = Math.floor(t / 24);
  c.day += days;
  c.hour = t - days * 24;
}

/** Avance l'horloge de dt secondes réelles ; renvoie les heures de jeu écoulées. */
export function advanceClock(c: GameClock, dtReal: number): number {
  const hours = dtReal / CLOCK.realSecondsPerHour;
  addHours(c, hours);
  return hours;
}

export const isNight = (hour: number) => hour >= CLOCK.nightFrom || hour < CLOCK.nightTo;

/** « Jour 2, 06:05 » */
export function formatClock(c: GameClock): string {
  const minutes = Math.floor(c.hour * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `Jour ${c.day}, ${hh}:${mm}`;
}

/** Lumière à une heure donnée. Couleurs en 0xRRGGBB (sRGB), comme dans le reste du code. */
export interface DayLight {
  skyTop: number;
  skyMid: number;
  /** horizon du dôme céleste, et couleur de la brume */
  skyBottom: number;
  cloudLit: number;
  cloudShade: number;
  fogDensity: number;
  exposure: number;
  /** facteur des reflets d'environnement (scene.environmentIntensity) */
  env: number;
  ambient: number;
  ambientI: number;
  hemiSky: number;
  hemiGround: number;
  hemiI: number;
  /** soleil le jour, lune la nuit : couleur, intensité, position relative au joueur (m) */
  sun: number;
  sunI: number;
  sunX: number;
  sunY: number;
  sunZ: number;
  rim: number;
  rimI: number;
  /** disque du soleil, ou de la lune */
  disc: number;
  mountainFar: number;
  mountainNear: number;
  /** 0 éteint … 1 allumé : fenêtres, lampadaires, halos des phares */
  lightsOn: number;
  /** 0 nuit noire … 1 plein jour : voile de brume urbaine, pluie visible */
  daylight: number;
}

/** Nature de chaque champ : une couleur s'interpole canal par canal. Le Record force la liste complète. */
const KIND: Record<keyof DayLight, 'color' | 'number'> = {
  skyTop: 'color',
  skyMid: 'color',
  skyBottom: 'color',
  cloudLit: 'color',
  cloudShade: 'color',
  fogDensity: 'number',
  exposure: 'number',
  env: 'number',
  ambient: 'color',
  ambientI: 'number',
  hemiSky: 'color',
  hemiGround: 'color',
  hemiI: 'number',
  sun: 'color',
  sunI: 'number',
  sunX: 'number',
  sunY: 'number',
  sunZ: 'number',
  rim: 'color',
  rimI: 'number',
  disc: 'color',
  mountainFar: 'color',
  mountainNear: 'color',
  lightsOn: 'number',
  daylight: 'number'
};
const FIELDS = Object.keys(KIND) as (keyof DayLight)[];

/** Mélange de deux couleurs 0xRRGGBB ; exact aux extrémités. */
export function lerpHex(a: number, b: number, t: number): number {
  const ch = (shift: number) => {
    const x = (a >> shift) & 255;
    const y = (b >> shift) & 255;
    return Math.round(x + (y - x) * t) << shift;
  };
  return ch(16) | ch(8) | ch(0);
}

export function lerpLight(a: DayLight, b: DayLight, t: number, out: DayLight = { ...a }): DayLight {
  for (const f of FIELDS) out[f] = KIND[f] === 'color' ? lerpHex(a[f], b[f], t) : a[f] + (b[f] - a[f]) * t;
  return out;
}

/** Ciel du coucher de soleil propre à la ligne (TaxibeLine.skyTopHex / skyHorizonHex). */
export interface LineSky {
  top: string;
  horizon: string;
}

const hex = (s: string) => parseInt(s.replace('#', ''), 16);

/**
 * Images clés d'une journée à Antananarivo (lever vers 6 h, coucher vers 18 h).
 * Midi (12 h) et le coucher de soleil (17 h 30) reprennent à l'identique les deux
 * ambiances d'origine du menu ; les autres heures sont interpolées entre elles.
 */
export function dayKeys(sky: LineSky): [number, DayLight][] {
  const midday: DayLight = {
    skyTop: 0x1d4ed8, skyMid: 0x60a5fa, skyBottom: 0xdbeafe, cloudLit: 0xffffff, cloudShade: 0xaeb9c8,
    fogDensity: 0.0021, exposure: 1.08, env: 1.0,
    ambient: 0xf8fafc, ambientI: 0.22, hemiSky: 0x7dd3fc, hemiGround: 0x9a3b26, hemiI: 0.75,
    sun: 0xfff3df, sunI: 3.2, sunX: 60, sunY: 105, sunZ: -40,
    rim: 0xb9d8ff, rimI: 0.4, disc: 0xfef08a, mountainFar: 0x9fb3c4, mountainNear: 0x7d8f86,
    lightsOn: 0, daylight: 1
  };
  const golden: DayLight = {
    skyTop: hex(sky.top), skyMid: 0xea580c, skyBottom: hex(sky.horizon), cloudLit: 0xffd2a8, cloudShade: 0xb9727a,
    fogDensity: 0.0026, exposure: 1.15, env: 0.9,
    ambient: 0xb8b6dc, ambientI: 0.25, hemiSky: 0x8f9ccc, hemiGround: 0x6e4636, hemiI: 0.55,
    sun: 0xffa25a, sunI: 2.6, sunX: 115, sunY: 34, sunZ: 70,
    rim: 0xffc38a, rimI: 0.55, disc: 0xff7b38, mountainFar: 0xb9806e, mountainNear: 0x8a5a4e,
    lightsOn: 1, daylight: 1
  };
  // nuit : clair de lune bleuté, ville éclairée par ses fenêtres et ses lampadaires
  const night: DayLight = {
    skyTop: 0x02050f, skyMid: 0x0a1430, skyBottom: 0x1f2238, cloudLit: 0x2a3048, cloudShade: 0x121624,
    fogDensity: 0.003, exposure: 1.25, env: 0.12,
    ambient: 0x5a6aa0, ambientI: 0.2, hemiSky: 0x34406a, hemiGround: 0x1c1612, hemiI: 0.32,
    sun: 0x9fb4e0, sunI: 0.45, sunX: -50, sunY: 115, sunZ: 45,
    rim: 0x4a5a8a, rimI: 0.15, disc: 0xe8ecff, mountainFar: 0x1a2034, mountainNear: 0x121624,
    lightsOn: 1, daylight: 0.12
  };
  // aube : heure bleue et brume matinale de la cuvette de Tana
  const dawn: DayLight = {
    skyTop: 0x101c44, skyMid: 0x4a4a7a, skyBottom: 0xc08a78, cloudLit: 0xd09a8a, cloudShade: 0x4a4660,
    fogDensity: 0.0036, exposure: 1.22, env: 0.35,
    ambient: 0x8a90c0, ambientI: 0.2, hemiSky: 0x5a6a9a, hemiGround: 0x3a2a24, hemiI: 0.4,
    sun: 0xff8a50, sunI: 0.15, sunX: -130, sunY: -6, sunZ: -40,
    rim: 0x8a7aa0, rimI: 0.25, disc: 0xff7040, mountainFar: 0x5a5070, mountainNear: 0x3a3448,
    lightsOn: 1, daylight: 0.45
  };
  const sunrise: DayLight = {
    skyTop: 0x3256a8, skyMid: 0xf0a070, skyBottom: 0xffd0a0, cloudLit: 0xffd8b0, cloudShade: 0xa07a88,
    fogDensity: 0.0032, exposure: 1.15, env: 0.7,
    ambient: 0xc0b8d8, ambientI: 0.22, hemiSky: 0x8a9ccc, hemiGround: 0x6a4434, hemiI: 0.55,
    sun: 0xff9a58, sunI: 2.0, sunX: -125, sunY: 22, sunZ: -55,
    rim: 0xffc090, rimI: 0.5, disc: 0xff8a48, mountainFar: 0xa88070, mountainNear: 0x7a5a50,
    lightsOn: 0.3, daylight: 0.85
  };
  const morning: DayLight = {
    skyTop: 0x2458d0, skyMid: 0x70aef6, skyBottom: 0xe2ecf6, cloudLit: 0xffffff, cloudShade: 0xb0b8c8,
    fogDensity: 0.0025, exposure: 1.1, env: 0.95,
    ambient: 0xeef0f8, ambientI: 0.22, hemiSky: 0x84c8f4, hemiGround: 0x8a3e2a, hemiI: 0.7,
    sun: 0xffe8c8, sunI: 2.9, sunX: -70, sunY: 85, sunZ: -70,
    rim: 0xc0d8f8, rimI: 0.42, disc: 0xfee8a0, mountainFar: 0xa0b0c0, mountainNear: 0x7d8a80,
    lightsOn: 0, daylight: 1
  };
  const afternoon: DayLight = {
    skyTop: 0x1f50d4, skyMid: 0x66a6f6, skyBottom: 0xdce8f8, cloudLit: 0xfff8f0, cloudShade: 0xb0b4c4,
    fogDensity: 0.0022, exposure: 1.1, env: 1.0,
    ambient: 0xf4f2f4, ambientI: 0.22, hemiSky: 0x80ccf8, hemiGround: 0x96402a, hemiI: 0.72,
    sun: 0xffeccc, sunI: 3.0, sunX: 100, sunY: 72, sunZ: 25,
    rim: 0xc8d4f0, rimI: 0.42, disc: 0xfee890, mountainFar: 0xa8acb8, mountainNear: 0x828a80,
    lightsOn: 0, daylight: 1
  };
  // juste après le coucher : ciel violet, soleil sous l'horizon
  const dusk: DayLight = {
    skyTop: 0x1a1c48, skyMid: 0x8a3c5a, skyBottom: 0xd07a5c, cloudLit: 0xe09080, cloudShade: 0x5a3a52,
    fogDensity: 0.0028, exposure: 1.2, env: 0.4,
    ambient: 0x8a84b8, ambientI: 0.22, hemiSky: 0x5a5a8a, hemiGround: 0x3a2620, hemiI: 0.42,
    sun: 0xff7040, sunI: 0.25, sunX: 122, sunY: -4, sunZ: 88,
    rim: 0xb07a90, rimI: 0.3, disc: 0xff6030, mountainFar: 0x6a4a5a, mountainNear: 0x4a3440,
    lightsOn: 1, daylight: 0.5
  };
  return [
    [0, night],
    [4.8, night],
    [5.6, dawn],
    [6.4, sunrise],
    [8.5, morning],
    [12, midday],
    [15.5, afternoon],
    // les lampes s'allument d'un coup vers 17 h, pas dès le milieu de l'après-midi
    [17, { ...lerpLight(afternoon, golden, 0.75), lightsOn: 0 }],
    [17.5, golden],
    [18.3, dusk],
    [19.2, night],
    [24, night]
  ];
}

/** Lumière à l'heure `hour`, interpolée entre les images clés ; écrite dans `out`. */
export function dayLightAt(keys: [number, DayLight][], hour: number, out: DayLight): DayLight {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1][0] <= h) i++;
  const [h0, a] = keys[i];
  const [h1, b] = keys[i + 1];
  return lerpLight(a, b, h1 > h0 ? (h - h0) / (h1 - h0) : 0, out);
}
