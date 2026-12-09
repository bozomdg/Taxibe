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
}

export const startingNeeds = (): Needs => ({ hunger: 30, thirst: 38, stress: 32, intoxication: 0 });

const clamp100 = (v: number) => Math.min(100, Math.max(0, v));

/** Fait passer le temps sur les besoins. */
export function tickNeeds(n: Needs, dt: number, opts: { fast: boolean; walking: boolean }): void {
  n.hunger = clamp100(n.hunger + dt * NEEDS_RATES.hungerPerSec);
  n.thirst = clamp100(n.thirst + dt * (NEEDS_RATES.thirstPerSec + (opts.walking ? NEEDS_RATES.thirstWalkingBonus : 0)));
  n.stress = clamp100(n.stress + dt * (opts.fast ? NEEDS_RATES.stressDrivingFast : NEEDS_RATES.stressCalm));
  n.intoxication = clamp100(n.intoxication - dt * NEEDS_RATES.intoxicationDecay);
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
      return 'Une bonne rasade d’eau : la soif diminue.';
    case 'beer':
      n.thirst = clamp100(n.thirst - 34);
      n.stress = clamp100(n.stress - 8);
      n.intoxication = clamp100(n.intoxication + 19);
      return 'Bière : gorgée prise. La soif diminue.';
    case 'toka':
      n.thirst = clamp100(n.thirst - 23);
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
