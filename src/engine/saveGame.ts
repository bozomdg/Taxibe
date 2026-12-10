/**
 * Sauvegarde de la partie, une seule comme dans My Summer Car, écrite quand le chauffeur se
 * couche dans son lit. Le stockage est injecté (localStorage dans le jeu) ; la lecture valide
 * tout ce qu'elle relit (données d'un navigateur, donc modifiables à la main) et renvoie null
 * plutôt que de laisser passer une valeur incohérente. Testée par tools/dayCheck.ts.
 */
import { PART_IDS, type Maintenance, type PartState, type SpareItem } from './maintenance';
import { startingInventory, type Inventory, type Needs } from './survival';

export const SAVE_KEY = 'taxibe-save-v1';

export interface SaveData {
  v: 1;
  lineId: string;
  vehicleId: string;
  day: number;
  hour: number;
  money: number;
  needs: Needs;
  inventory: Inventory;
  maint: Maintenance;
  /** taxi-be garé : position projetée sur la ligne (z monde, écart à l'axe) et état mécanique */
  bus: {
    z: number;
    laneOffset: number;
    routeDir: 1 | -1;
    /** rue où il est garé (0 ou absent : la ligne) et cap monde de la caisse ; absents des sauvegardes d'avant la phase 3 */
    street?: number;
    yaw?: number;
    fuel: number;
    battery: number;
    engineHealth: number;
    /** 0 … 1, comme dans drivetrain.ts */
    clutchWear: number;
    suspension: number;
    odometerKm: number;
  };
  /** date réelle de l'écriture (affichage seulement) */
  savedAt: string;
}

/** Ce que le jeu utilise de localStorage. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Écrit la sauvegarde ; faux si le navigateur refuse (quota, navigation privée). */
export function writeSave(store: KeyValueStore, data: SaveData): boolean {
  try {
    store.setItem(SAVE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/** Relit la sauvegarde ; null si elle est absente, illisible ou incohérente. Ne lève jamais. */
export function readSave(store: KeyValueStore): SaveData | null {
  try {
    const raw = store.getItem(SAVE_KEY);
    return raw ? validSave(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
/** nombre fini dans [lo, hi], sinon null */
const num = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null;

/** Recopie champ par champ une sauvegarde relue ; null au premier champ invalide. */
export function validSave(raw: unknown): SaveData | null {
  if (!isObj(raw) || raw.v !== 1 || typeof raw.lineId !== 'string' || typeof raw.vehicleId !== 'string') return null;
  const day = num(raw.day, 1, 1e6);
  const hour = num(raw.hour, 0, 24);
  const money = num(raw.money, -1e9, 1e12);
  if (day === null || hour === null || money === null || !Number.isInteger(day)) return null;

  if (!isObj(raw.needs)) return null;
  const needs = {} as Needs;
  for (const k of ['hunger', 'thirst', 'stress', 'intoxication', 'bladder', 'fatigue'] as const) {
    const v = num(raw.needs[k], 0, 100);
    if (v === null) return null;
    needs[k] = v;
  }

  if (!isObj(raw.inventory)) return null;
  const inventory = startingInventory();
  for (const k of Object.keys(inventory) as (keyof Inventory)[]) {
    const v = num(raw.inventory[k], 0, 1e6);
    if (v === null || !Number.isInteger(v)) return null;
    inventory[k] = v;
  }

  const m = raw.maint;
  if (!isObj(m) || !isObj(m.parts) || !isObj(m.stock)) return null;
  const maint = { parts: {}, stock: {} } as Maintenance;
  for (const id of PART_IDS) {
    const p = m.parts[id];
    if (!isObj(p)) return null;
    const cond = num(p.cond, 0, 100);
    if (cond === null || typeof p.installed !== 'boolean' || (p.warn !== 0 && p.warn !== 1 && p.warn !== 2)) return null;
    maint.parts[id] = { cond, installed: p.installed, warn: p.warn } satisfies PartState;
    const list = m.stock[id];
    if (!Array.isArray(list) || list.length > 100) return null;
    const stock: SpareItem[] = [];
    for (const it of list) {
      if (!isObj(it)) return null;
      const c = num(it.cond, 0, 100);
      const charge = it.charge === undefined ? undefined : num(it.charge, 0, 100);
      if (c === null || charge === null) return null;
      stock.push(charge === undefined ? { cond: c } : { cond: c, charge });
    }
    maint.stock[id] = stock;
  }

  const b = raw.bus;
  if (!isObj(b) || (b.routeDir !== 1 && b.routeDir !== -1)) return null;
  // dans une ruelle, l'écart à l'axe de la ligne dépasse la chaussée (jusqu'à ~80 m)
  const street = b.street === undefined ? undefined : num(b.street, 0, 16);
  const bus = {
    z: num(b.z, 0, 1e6),
    laneOffset: num(b.laneOffset, -400, 400),
    routeDir: b.routeDir,
    street: street !== undefined && street !== null && !Number.isInteger(street) ? null : street,
    yaw: b.yaw === undefined ? undefined : num(b.yaw, -10, 10),
    fuel: num(b.fuel, 0, 100),
    battery: num(b.battery, 0, 100),
    engineHealth: num(b.engineHealth, 0, 100),
    clutchWear: num(b.clutchWear, 0, 1),
    suspension: num(b.suspension, 0, 100),
    odometerKm: num(b.odometerKm, 0, 1e8)
  };
  if (Object.values(bus).some((v) => v === null)) return null;

  return {
    v: 1,
    lineId: raw.lineId,
    vehicleId: raw.vehicleId,
    day,
    hour: hour % 24,
    money,
    needs,
    inventory,
    maint,
    bus: bus as SaveData['bus'],
    savedAt: typeof raw.savedAt === 'string' ? raw.savedAt.slice(0, 40) : ''
  };
}
