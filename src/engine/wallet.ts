import type { TaxibeVehicleSpec } from '../data/madagascarData';

export type PartId = 'engine' | 'suspension' | 'tyres';

/** Caisse et atelier du joueur, gardés d'une partie à l'autre dans le navigateur. */
export interface Save {
  ariary: number;
  /** Niveau des pièces montées, par véhicule */
  levels: Record<string, Partial<Record<PartId, number>>>;
  /** Couleur de bandeau choisie, par véhicule */
  paint: Record<string, string>;
}

export interface Part {
  id: PartId;
  label: string;
  effect: string;
  price: number;
  /** Gain par niveau sur les valeurs que lit la physique */
  gain: Partial<Record<'acceleration' | 'maxSpeedKmh' | 'suspension' | 'handling', number>>;
}

export const MAX_LEVEL = 3;
export const PAINT_PRICE = 8000;
export const PARTS: Part[] = [
  {
    id: 'engine',
    label: 'Moteur',
    effect: 'Reprises plus franches et vitesse de pointe plus haute, surtout en côte.',
    price: 15000,
    gain: { acceleration: 0.1, maxSpeedKmh: 0.05 }
  },
  {
    id: 'suspension',
    label: 'Amortisseurs renforcés',
    effect: 'La caisse rebondit moins et chaque lavaka abîme moins le taxibe.',
    price: 12000,
    gain: { suspension: 0.15 }
  },
  {
    id: 'tyres',
    label: 'Pneus',
    effect: 'Direction plus vive et meilleure accroche en virage.',
    price: 9000,
    gain: { handling: 0.06 }
  }
];

const KEY = 'taxibe:save:v1';
const NEW_GAME: Save = { ariary: 3600, levels: {}, paint: {} };

export function parseSave(raw: string | null): Save {
  try {
    const save = JSON.parse(raw ?? 'null');
    if (Number.isFinite(save?.ariary) && save.levels && save.paint) return save;
  } catch {
    /* sauvegarde illisible : nouvelle partie */
  }
  return NEW_GAME;
}

export function loadSave(): Save {
  try {
    return parseSave(localStorage.getItem(KEY));
  } catch {
    /* stockage bloqué (navigation privée, page intégrée) : nouvelle partie */
    return NEW_GAME;
  }
}

export function storeSave(save: Save): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    /* stockage plein ou bloqué : la partie continue sans sauvegarde */
  }
}

/** Recette (montant positif) ou amende (négatif) ; la caisse ne descend pas sous zéro. */
export const earn = (save: Save, amount: number): Save => ({ ...save, ariary: Math.max(0, save.ariary + amount) });

/** Achat : rend la sauvegarde inchangée si la caisse ne suffit pas. */
export const pay = (save: Save, price: number, bought: Partial<Save> = {}): Save =>
  save.ariary < price ? save : { ...save, ...bought, ariary: save.ariary - price };

export const levelOf = (save: Save, vehicleId: string, part: Part): number => save.levels[vehicleId]?.[part.id] ?? 0;

export const partPrice = (part: Part, level: number): number => part.price * (level + 1);

export function buyPart(save: Save, vehicleId: string, part: Part): Save {
  const level = levelOf(save, vehicleId, part);
  if (level >= MAX_LEVEL) return save;
  const levels = { ...save.levels, [vehicleId]: { ...save.levels[vehicleId], [part.id]: level + 1 } };
  return pay(save, partPrice(part, level), { levels });
}

export const repaint = (save: Save, vehicleId: string, hex: string): Save =>
  pay(save, PAINT_PRICE, { paint: { ...save.paint, [vehicleId]: hex } });

export const repairPrice = (suspensionHealth: number): number => (100 - suspensionHealth) * 80;

/** Véhicule tel qu'il roule : valeurs d'usine + pièces montées + peinture. */
export function tune(vehicle: TaxibeVehicleSpec, save: Save): TaxibeVehicleSpec {
  const tuned = { ...vehicle, stripeHex: save.paint[vehicle.id] ?? vehicle.stripeHex };
  for (const part of PARTS) {
    for (const stat of Object.keys(part.gain) as (keyof Part['gain'])[]) {
      tuned[stat] *= 1 + part.gain[stat]! * levelOf(save, vehicle.id, part);
    }
  }
  return tuned;
}
