/**
 * Besoins du chauffeur et achats, dans l'esprit de My Summer Car : la faim et la soif
 * montent sans cesse, tout ce qui se mange ou se boit s'achète, et 100 % de faim ou de
 * soif tue. Logique pure (aucune dépendance à three.js) : testée par tools/survivalCheck.ts.
 */

/** Montée des besoins par seconde de jeu (équilibrage : une faim pleine en ~25 min). */
export const NEEDS_RATES = {
  hungerPerSec: 0.045,
  thirstPerSec: 0.06,
  /** la soif monte plus vite quand on marche (soleil des Hautes Terres) */
  thirstWalkingBonus: 0.03,
  stressDrivingFast: 0.16,
  stressCalm: 0.035,
  intoxicationDecay: 0.22,
  /** la vessie se remplit seule (pleine en ~45 min), et surtout quand on boit (BLADDER_FROM_DRINK) */
  bladderPerSec: 0.037,
  /** vessie au-delà de warnAt : l'envie stresse */
  stressBladderUrgent: 0.12,
  /** au-delà de ce seuil, la jauge est affichée en alerte */
  warnAt: 80,
  dangerAt: 92
} as const;

/** Prix du gasoil à la pompe, en Ariary par % de jauge (équilibrage jeu, pas le prix réel au litre). */
export const FUEL_PRICE_PER_PERCENT = 150;
/** Débit de la pompe, % de jauge par seconde (F maintenu). */
export const PUMP_RATE_PERCENT = 6;
/** Contenu d'un bidon versé dans le réservoir. */
export const JERRYCAN_PERCENT = 15;

/** Ce que chaque boisson ajoute à la vessie (%). */
export const BLADDER_FROM_DRINK = { rano: 22, beer: 28, toka: 16 } as const;

/** Pipi (touche U maintenue, à pied) et doigt d'honneur (touche G). */
export const GESTURES = {
  /** % de vessie vidé par seconde : une vessie pleine en ~7 s */
  peeRatePerSec: 14,
  /** soulagement pendant qu'on fait pipi */
  peeStressPerSec: 1.6,
  /** vessie à 100 % : on se fait dessus */
  wetStress: 30,
  fingerStress: 6,
  /** secondes entre deux doigts d'honneur qui comptent */
  fingerCooldown: 1.4
} as const;

export type ItemId = 'vary' | 'mofo' | 'rano' | 'beer' | 'toka' | 'cigarettes' | 'jerrycan';

export interface ShopItem {
  label: string;
  /** ce que l'article fait, affiché dans l'épicerie */
  effect: string;
  price: number;
  /** mangé sur place, rien n'entre dans l'inventaire */
  eatHere?: boolean;
  /** nombre d'unités ajoutées à l'inventaire par achat */
  units?: number;
}

/** Épicerie-gargote (« hotely ») des arrêts de taxi-be et des quartiers. */
export const SHOP_ITEMS: Record<ItemId, ShopItem> = {
  vary: { label: 'Vary sy laoka (sur place)', effect: 'faim −70 %', price: 2000, eatHere: true },
  mofo: { label: 'Mofo gasy', effect: 'faim −25 % (touche 4)', price: 400 },
  rano: { label: 'Rano, bouteille d’eau', effect: 'soif −40 % (touche 5)', price: 1000 },
  beer: { label: 'Bière', effect: 'soif −34 %, ivresse (touche 1)', price: 2500 },
  toka: { label: 'Toka gasy', effect: 'soif −23 %, forte ivresse (touche 2)', price: 1500 },
  cigarettes: { label: 'Cigarettes ×5', effect: 'stress −17 % chacune (touche 3)', price: 1000, units: 5 },
  jerrycan: { label: 'Bidon de gasoil', effect: `+${JERRYCAN_PERCENT} % de réservoir, à verser près du taxi-be (touche 6)`, price: 3500 }
};

export type Inventory = Record<ItemId, number>;

export const startingInventory = (): Inventory => ({
  vary: 0,
  mofo: 1,
  rano: 1,
  beer: 2,
  toka: 1,
  cigarettes: 5,
  jerrycan: 0
});

export interface Needs {
  hunger: number;
  thirst: number;
  stress: number;
  intoxication: number;
  bladder: number;
  /** 0 reposé … 100 épuisé (tickFatigue, sleepNeeds) */
  fatigue: number;
}

/**
 * Fatigue : elle monte avec les heures de jeu, plus vite au volant et la nuit. Bâillements dès
 * yawnAt, vue floue et coups de volant dès blurAt, micro-sommeils dès microSleepAt, et au-delà
 * d'asleepAt on s'endort au volant. Elle ne tue pas : à 100 %, à l'arrêt, on s'effondre.
 */
export const FATIGUE = {
  /** points par heure de jeu : reposé → épuisé en ~22 h, ~13 h la nuit au volant */
  perGameHour: 4.5,
  drivingMult: 1.3,
  nightMult: 1.5,
  start: 30,
  yawnAt: 55,
  blurAt: 70,
  microSleepAt: 85,
  asleepAt: 95,
  /** fatigue effacée par heure de sommeil (8 h effacent 100 %) */
  recoverPerHour: 12.5,
  /** en dessous, on n'a pas sommeil */
  minToSleep: 25,
  maxSleepHours: 10,
  /** heures perdues quand on s'effondre */
  faintHours: 2
} as const;

/** Ce qui change par heure de sommeil (on a moins faim et soif en dormant qu'éveillé). */
export const SLEEP_RATES = { hunger: 2.5, thirst: 3, bladder: 4, stress: -4, intoxication: -12 } as const;

export const startingNeeds = (): Needs => ({
  hunger: 30,
  thirst: 38,
  stress: 32,
  intoxication: 0,
  bladder: 20,
  fatigue: FATIGUE.start
});

const clamp100 = (v: number) => Math.min(100, Math.max(0, v));

/** Fait passer le temps sur les besoins. */
export function tickNeeds(n: Needs, dt: number, opts: { fast: boolean; walking: boolean }): void {
  n.hunger = clamp100(n.hunger + dt * NEEDS_RATES.hungerPerSec);
  n.thirst = clamp100(n.thirst + dt * (NEEDS_RATES.thirstPerSec + (opts.walking ? NEEDS_RATES.thirstWalkingBonus : 0)));
  n.stress = clamp100(n.stress + dt * (opts.fast ? NEEDS_RATES.stressDrivingFast : NEEDS_RATES.stressCalm));
  n.intoxication = clamp100(n.intoxication - dt * NEEDS_RATES.intoxicationDecay);
  n.bladder = clamp100(n.bladder + dt * NEEDS_RATES.bladderPerSec);
  if (n.bladder >= NEEDS_RATES.warnAt) n.stress = clamp100(n.stress + dt * NEEDS_RATES.stressBladderUrgent);
}

/** Fait monter la fatigue de `gameHours` heures de jeu. */
export function tickFatigue(n: Needs, gameHours: number, opts: { driving: boolean; night: boolean }): void {
  const mult = (opts.driving ? FATIGUE.drivingMult : 1) * (opts.night ? FATIGUE.nightMult : 1);
  n.fatigue = clamp100(n.fatigue + gameHours * FATIGUE.perGameHour * mult);
}

/**
 * Heures de sommeil d'une nuit au lit : de quoi effacer la fatigue, mais on se réveille
 * avant que la faim ou la soif n'atteignent 95 %. 0 si l'on n'a pas sommeil.
 */
export function sleepHours(n: Needs): number {
  if (n.fatigue < FATIGUE.minToSleep) return 0;
  return Math.max(
    0,
    Math.min(
      n.fatigue / FATIGUE.recoverPerHour,
      FATIGUE.maxSleepHours,
      (95 - n.hunger) / SLEEP_RATES.hunger,
      (95 - n.thirst) / SLEEP_RATES.thirst
    )
  );
}

/** Dort `hours` heures : la fatigue s'efface, faim, soif et vessie montent lentement. */
export function sleepNeeds(n: Needs, hours: number): void {
  n.fatigue = clamp100(n.fatigue - hours * FATIGUE.recoverPerHour);
  n.hunger = clamp100(n.hunger + hours * SLEEP_RATES.hunger);
  n.thirst = clamp100(n.thirst + hours * SLEEP_RATES.thirst);
  n.bladder = clamp100(n.bladder + hours * SLEEP_RATES.bladder);
  n.stress = clamp100(n.stress + hours * SLEEP_RATES.stress);
  n.intoxication = clamp100(n.intoxication + hours * SLEEP_RATES.intoxication);
}

/** Effets de la fatigue en cours : paupières, bâillement, micro-sommeil, coup de volant. */
export interface Drowsy {
  /** 0 yeux ouverts … 1 fermés */
  lids: number;
  /** secondes d'yeux fermés restantes (micro-sommeil ou endormissement) */
  closedLeft: number;
  nextLapse: number;
  yawnLeft: number;
  nextYawn: number;
  /** coup de volant involontaire : -1 droite, 1 gauche, 0 aucun */
  twitch: -1 | 0 | 1;
  twitchLeft: number;
  nextTwitch: number;
}

export const newDrowsy = (): Drowsy => ({
  lids: 0,
  closedLeft: 0,
  nextLapse: 6,
  yawnLeft: 0,
  nextYawn: 8,
  twitch: 0,
  twitchLeft: 0,
  nextTwitch: 10
});

/** Avance les effets de fatigue de dt secondes ; renvoie l'événement à annoncer, ou null. */
export function drowsyStep(
  d: Drowsy,
  fatigue: number,
  dt: number,
  rand: () => number
): 'yawn' | 'microsleep' | 'asleep' | null {
  let event: 'yawn' | 'microsleep' | 'asleep' | null = null;
  d.closedLeft = Math.max(0, d.closedLeft - dt);
  d.yawnLeft = Math.max(0, d.yawnLeft - dt);
  d.twitchLeft = Math.max(0, d.twitchLeft - dt);
  if (d.twitchLeft === 0) d.twitch = 0;
  // plus on est fatigué, plus c'est fréquent (k : 0 au seuil, 1 à 100 %)
  if (fatigue >= FATIGUE.yawnAt) {
    d.nextYawn -= dt;
    if (d.nextYawn <= 0 && d.closedLeft === 0) {
      const k = (fatigue - FATIGUE.yawnAt) / (100 - FATIGUE.yawnAt);
      d.yawnLeft = 2.2;
      d.nextYawn = (20 + rand() * 30) * (1 - 0.6 * k);
      event = 'yawn';
    }
  } else d.nextYawn = 8;
  if (fatigue >= FATIGUE.blurAt) {
    d.nextTwitch -= dt;
    if (d.nextTwitch <= 0) {
      d.twitch = rand() < 0.5 ? -1 : 1;
      d.twitchLeft = 0.25 + rand() * 0.35;
      d.nextTwitch = 7 + rand() * 14;
    }
  } else d.nextTwitch = 10;
  if (fatigue >= FATIGUE.microSleepAt) {
    d.nextLapse -= dt;
    if (d.nextLapse <= 0) {
      const deep = fatigue >= FATIGUE.asleepAt;
      d.closedLeft = deep ? 2.5 + rand() * 1.5 : 0.6 + rand() * 0.8;
      d.nextLapse = deep ? 5 + rand() * 6 : 10 + rand() * 16;
      event = deep ? 'asleep' : 'microsleep';
    }
  } else d.nextLapse = 6;
  const heavy = fatigue >= FATIGUE.blurAt ? 0.1 + ((fatigue - FATIGUE.blurAt) / (100 - FATIGUE.blurAt)) * 0.15 : 0;
  const target = d.closedLeft > 0 ? 1 : d.yawnLeft > 0 ? 0.5 : heavy;
  // les yeux se ferment vite et se rouvrent lentement
  d.lids += (target - d.lids) * (1 - Math.exp(-(target > d.lids ? 9 : 3) * dt));
  return event;
}

/** Flou de la vue (px) dû à la fatigue ; les larmes d'un bâillement brouillent un peu plus. */
export function blurPx(fatigue: number, d: Drowsy): number {
  const tired = fatigue >= FATIGUE.blurAt ? ((fatigue - FATIGUE.blurAt) / (100 - FATIGUE.blurAt)) * 2.4 : 0;
  return tired + (d.yawnLeft > 0 ? 0.8 : 0);
}

/** On s'effondre de fatigue : quelques heures perdues au sol. Renvoie les heures écoulées. */
export function faint(n: Needs): number {
  sleepNeeds(n, FATIGUE.faintHours);
  return FATIGUE.faintHours;
}

/** Vessie pleine : on se fait dessus (vessie vidée, gros stress). Renvoie le message, ou null. */
export function wetSelf(n: Needs): string | null {
  if (n.bladder < 100) return null;
  n.bladder = 0;
  n.stress = clamp100(n.stress + GESTURES.wetStress);
  return 'Trop tard… tu t’es fait dessus. La honte, et le stress qui monte.';
}

/** Pipi pendant dt : vide la vessie et détend. Faux quand la vessie est vide. */
export function peeStep(n: Needs, dt: number): boolean {
  if (n.bladder <= 0) return false;
  n.bladder = clamp100(n.bladder - dt * GESTURES.peeRatePerSec);
  n.stress = clamp100(n.stress - dt * GESTURES.peeStressPerSec);
  return n.bladder > 0;
}

/** Doigt d'honneur : un peu de stress en moins. */
export function middleFinger(n: Needs): void {
  n.stress = clamp100(n.stress - GESTURES.fingerStress);
}

export type DeathCause = 'faim' | 'soif' | 'renverse';

/** 100 % de faim ou de soif : le chauffeur meurt (la soif tue la première). */
export function deathCause(n: Needs): DeathCause | null {
  if (n.thirst >= 100) return 'soif';
  if (n.hunger >= 100) return 'faim';
  return null;
}

export const DEATH_TEXT: Record<DeathCause, string> = {
  faim: 'Le chauffeur s’est effondré au volant : mort de faim.',
  soif: 'Le chauffeur est mort de soif sous le soleil de Tana.',
  renverse: 'Renversé par une voiture en traversant la rue.'
};

/** Achat à l'épicerie. Renvoie l'argent restant et le message affiché. */
export function buy(
  id: ItemId,
  money: number,
  inv: Inventory,
  needs: Needs
): { money: number; message: string } {
  const item = SHOP_ITEMS[id];
  if (money < item.price) {
    return { money, message: `Pas assez d’argent : ${item.label} coûte ${item.price} Ar.` };
  }
  if (item.eatHere) {
    needs.hunger = clamp100(needs.hunger - 70);
    needs.thirst = clamp100(needs.thirst + 5);
    return { money: money - item.price, message: `${item.label} : un bon plat chaud, la faim est calmée.` };
  }
  inv[id] += item.units ?? 1;
  return { money: money - item.price, message: `${item.label} acheté (${inv[id]} en poche).` };
}

/** Consommation d'un article de l'inventaire ; null si la poche est vide. */
export function consume(id: Exclude<ItemId, 'vary' | 'jerrycan'>, inv: Inventory, n: Needs): string | null {
  if (inv[id] <= 0) return null;
  inv[id] -= 1;
  switch (id) {
    case 'mofo':
      n.hunger = clamp100(n.hunger - 25);
      return 'Mofo gasy mangé : la faim recule.';
    case 'rano':
      n.thirst = clamp100(n.thirst - 40);
      n.bladder = clamp100(n.bladder + BLADDER_FROM_DRINK.rano);
      return 'Une bonne rasade d’eau : la soif diminue.';
    case 'beer':
      n.thirst = clamp100(n.thirst - 34);
      n.bladder = clamp100(n.bladder + BLADDER_FROM_DRINK.beer);
      n.stress = clamp100(n.stress - 8);
      n.intoxication = clamp100(n.intoxication + 19);
      return 'Bière : gorgée prise. La soif diminue.';
    case 'toka':
      n.thirst = clamp100(n.thirst - 23);
      n.bladder = clamp100(n.bladder + BLADDER_FROM_DRINK.toka);
      n.stress = clamp100(n.stress - 13);
      n.intoxication = clamp100(n.intoxication + 48);
      return 'Toka gasy : gorgée prise. L’ivresse monte plus vite.';
    case 'cigarettes':
      n.stress = clamp100(n.stress - 17);
      return `Cigarette gasy allumée, ${inv.cigarettes} restante(s).`;
  }
}

/** Plein à la pompe pendant dt : renvoie la jauge et l'argent après, et s'il a fallu s'arrêter. */
export function pumpFuel(
  fuelPercent: number,
  money: number,
  dt: number
): { fuelPercent: number; money: number; stop: 'plein' | 'argent' | null } {
  const want = Math.min(100 - fuelPercent, PUMP_RATE_PERCENT * dt);
  const affordable = money / FUEL_PRICE_PER_PERCENT;
  const added = Math.max(0, Math.min(want, affordable));
  const fuel = fuelPercent + added;
  const left = money - added * FUEL_PRICE_PER_PERCENT;
  return {
    fuelPercent: fuel,
    money: left,
    stop: fuel >= 99.999 ? 'plein' : added < want - 1e-9 ? 'argent' : null
  };
}
