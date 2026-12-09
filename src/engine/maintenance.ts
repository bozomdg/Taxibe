/**
 * Entretien du moteur, dans l'esprit de My Summer Car : chaque organe a une condition de 0 à 100 %
 * qui s'use à l'usage, se démonte et se remonte à la main, s'achète au garage. Une pièce usée ou
 * absente change la conduite (couple, démarrage, charge de la batterie, température, santé moteur).
 *
 * Logique pure (aucune dépendance à three.js), testée par tools/maintenanceCheck.ts. Le moteur
 * 3D (engineBay.ts) ne fait qu'afficher cet état ; la chaîne cinématique (drivetrain.ts) en lit
 * les effets via `DrivetrainFx`. Noms de pièces et idées de usure inspirés du changelog public de
 * My Summer Car ; aucune logique de ce jeu n'est reprise.
 */
import { neutralFx, type DrivetrainFx } from './drivetrain';

export type PartId =
  | 'battery'
  | 'alternator'
  | 'belt'
  | 'starter'
  | 'injectors'
  | 'fuelFilter'
  | 'airFilter'
  | 'oil'
  | 'radiator'
  | 'clutch';

/** Ordre d'affichage dans la liste de pièces. */
export const PART_IDS: PartId[] = [
  'battery',
  'alternator',
  'belt',
  'starter',
  'injectors',
  'fuelFilter',
  'airFilter',
  'oil',
  'radiator',
  'clutch'
];

export interface PartSpec {
  label: string;
  /** prix neuf au garage, en Ariary (le plein de gasoil coûte 15 000 Ar) */
  price: number;
  /** secondes à maintenir pour dévisser ou revisser */
  workSec: number;
  /** ce que fait une pièce usée, affiché dans la fiche */
  wearText: string;
  /** alerte quand la condition passe sous 25 % */
  lowText: string;
  /** alerte quand la pièce est absente */
  missingText: string;
}

export const PARTS: Record<PartId, PartSpec> = {
  battery: {
    label: 'Batterie',
    price: 35000,
    workSec: 1.4,
    wearText: 'Faible : le moteur est lancé mollement, jusqu’à ne plus partir.',
    lowText: 'Batterie fatiguée',
    missingText: 'Plus de batterie : le moteur ne se lance pas'
  },
  alternator: {
    label: 'Alternateur',
    price: 45000,
    workSec: 2.2,
    wearText: 'Usé : il recharge moins la batterie.',
    lowText: 'Alternateur usé : la batterie se vide',
    missingText: 'Plus d’alternateur : la batterie se vide'
  },
  belt: {
    label: 'Courroie d’alternateur',
    price: 5000,
    workSec: 1.6,
    wearText: 'Craquelée : elle patine, puis casse. Sans elle, plus de charge ni de pompe à eau.',
    lowText: 'Courroie craquelée',
    missingText: 'Courroie absente : plus de charge, le moteur chauffe'
  },
  starter: {
    label: 'Démarreur',
    price: 38000,
    workSec: 2.0,
    wearText: 'Usé : il tourne mollement et refuse parfois de lancer.',
    lowText: 'Démarreur fatigué',
    missingText: 'Plus de démarreur : le moteur ne se lance pas'
  },
  injectors: {
    label: 'Injecteurs',
    price: 55000,
    workSec: 2.6,
    wearText: 'Encrassés : moins de couple, démarrage plus long, fumée noire.',
    lowText: 'Injecteurs encrassés',
    missingText: 'Injecteurs démontés : le moteur ne démarre pas'
  },
  fuelFilter: {
    label: 'Filtre à gazole',
    price: 6000,
    workSec: 1.2,
    wearText: 'Colmaté : le moteur manque de carburant et finit par s’étouffer.',
    lowText: 'Filtre à gazole colmaté',
    missingText: 'Filtre à gazole absent : le moteur ne démarre pas'
  },
  airFilter: {
    label: 'Filtre à air',
    price: 5000,
    workSec: 1.0,
    wearText: 'Encrassé (la terre des pistes le bouche vite) : moins de couple.',
    lowText: 'Filtre à air encrassé',
    missingText: 'Filtre à air absent : la poussière use le moteur'
  },
  oil: {
    label: 'Huile moteur (vidange)',
    price: 7000,
    workSec: 1.8,
    wearText: 'Usée : le moteur s’use plus vite. À zéro il est détruit.',
    lowText: 'Huile usée : fais la vidange',
    missingText: 'Plus d’huile : le moteur va serrer'
  },
  radiator: {
    label: 'Radiateur',
    price: 40000,
    workSec: 2.4,
    wearText: 'Entartré : il refroidit moins bien, le moteur chauffe.',
    lowText: 'Radiateur entartré',
    missingText: 'Plus de radiateur : le moteur chauffe vite'
  },
  clutch: {
    label: 'Embrayage',
    price: 60000,
    workSec: 2.8,
    wearText: 'Usé : il patine et ne transmet plus tout le couple.',
    lowText: 'Embrayage usé',
    missingText: 'Plus d’embrayage : le taxi-be n’avance pas'
  }
};

/** Réglages d'équilibrage : pourcentage de condition perdu par seconde de jeu. */
export const WEAR = {
  airFilter: 0.034,
  /** la poussière des pistes de terre multiplie l'usure du filtre à air */
  dustMult: 2.2,
  fuelFilter: 0.022,
  oil: 0.028,
  belt: 0.011,
  injectors: 0.007,
  alternator: 0.005,
  battery: 0.0035,
  radiator: 0.004,
  /** radiateur : en plus au-delà de 108 °C */
  radiatorHot: 0.06,
  /** batterie : en plus quand la charge tombe sous 8 % */
  deepDischarge: 0.05,
  /** démarreur : par démarrage (à froid : ×1,5) */
  perStart: 0.8
} as const;

/** Seuils d'alerte (condition en %). */
export const WARN = { low: 25, critical: 10 } as const;

/** Stock de pièces en poche : condition de chaque exemplaire (et charge pour une batterie). */
export interface SpareItem {
  cond: number;
  charge?: number;
}

export interface PartState {
  /** 100 = neuf, 0 = hors d'usage */
  cond: number;
  installed: boolean;
  /** dernier niveau d'alerte annoncé : 0 aucun, 1 sous 25 %, 2 sous 10 % */
  warn: 0 | 1 | 2;
}

export interface Maintenance {
  parts: Record<PartId, PartState>;
  stock: Record<PartId, SpareItem[]>;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const clamp100 = (v: number) => clamp(v, 0, 100);

/** Un taxi-be d'occasion : rien n'est neuf, mais tout démarre. */
export function newMaintenance(): Maintenance {
  const start: Record<PartId, number> = {
    battery: 74,
    alternator: 82,
    belt: 58,
    starter: 77,
    injectors: 66,
    fuelFilter: 44,
    airFilter: 38,
    oil: 52,
    radiator: 85,
    clutch: 100
  };
  const parts = {} as Record<PartId, PartState>;
  const stock = {} as Record<PartId, SpareItem[]>;
  for (const id of PART_IDS) {
    parts[id] = { cond: start[id], installed: true, warn: 0 };
    stock[id] = [];
  }
  return { parts, stock };
}

export const isInstalled = (m: Maintenance, id: PartId) => m.parts[id].installed;
export const spareCount = (m: Maintenance, id: PartId) => m.stock[id].length;

/** Effets de l'état d'entretien sur la chaîne cinématique (à poser sur `drivetrain.fx` chaque image). */
export function effectsOf(m: Maintenance, ctx: { lights?: number; charge?: number } = {}): DrivetrainFx {
  const p = m.parts;
  const has = (id: PartId) => p[id].installed;
  const f = (id: PartId) => (has(id) ? clamp(p[id].cond / 100, 0, 1) : 0);
  const fx = neutralFx();

  // lancement : batterie (condition et charge) × démarreur
  const chargeF = clamp((ctx.charge ?? 100) / 35, 0, 1);
  fx.crankStrength =
    has('battery') && has('starter') ? f('battery') * chargeF * (0.3 + 0.7 * f('starter')) : 0;

  // injecteurs et filtres : couple, délai de démarrage, carburant. L'usure ne se sent qu'en dessous de ~55 % :
  // un taxi-be d'occasion garde presque toute sa puissance, c'est le filtre bouché qui coûte.
  const feel = (id: PartId) => (has(id) ? clamp(p[id].cond / 55, 0, 1) : 0);
  fx.powerMult = 0.62 + 0.38 * feel('injectors');
  // un lancement mou dure plus longtemps ; injecteurs encrassés : le moteur met plus de temps à prendre
  fx.startDelay = (1 - f('injectors')) * 1.1 + (1 - fx.crankStrength) * 0.9;
  fx.powerMult *= has('airFilter') ? 0.78 + 0.22 * feel('airFilter') : 0.88;
  if (has('fuelFilter') && p.fuelFilter.cond < 35) fx.powerMult *= 0.72 + 0.28 * (p.fuelFilter.cond / 35);
  fx.starve = has('fuelFilter') && p.fuelFilter.cond < 4;
  fx.noRun = !has('injectors') || !has('fuelFilter');

  // courroie : alternateur et pompe à eau
  const beltOk = has('belt') ? (f('belt') > 0.12 ? 1 : 0.5) : 0;
  fx.chargePerSec = has('alternator') ? 0.14 * (0.2 + 0.8 * f('alternator')) * beltOk : 0;
  fx.drainPerSec = 0.05 + (ctx.lights === 1 ? 0.03 : ctx.lights === 2 ? 0.06 : 0);

  // refroidissement
  fx.coolMult = (has('radiator') ? 0.55 + 0.45 * f('radiator') : 0.12) * (beltOk === 0 ? 0.3 : beltOk < 1 ? 0.7 : 1);

  // santé moteur : huile usée ou absente, poussière sans filtre
  fx.healthWearPerSec = has('oil') ? (1 - f('oil')) * (1 - f('oil')) * 0.1 : 0.9;
  if (!has('oil')) fx.heatMult = 1.25;
  if (!has('airFilter')) fx.healthWearPerSec += 0.03;

  fx.clutchMult = has('clutch') ? 1 : 0;
  return fx;
}

export interface WearCtx {
  dt: number;
  engineOn: boolean;
  /** régime / régime limiteur, 0..1 */
  rpmNorm: number;
  coolantTemp: number;
  /** roule sur une piste de terre (poussière) */
  dusty: boolean;
  /** charge de la batterie, % */
  charge: number;
  /** usure de l'embrayage de la chaîne cinématique, 0..1 (l'embrayage y est simulé) */
  clutchWear: number;
}

/** Fait vieillir les pièces ; renvoie les alertes à afficher (une seule fois par seuil franchi). */
export function tickWear(m: Maintenance, c: WearCtx): string[] {
  const msgs: string[] = [];
  const wear = (id: PartId, amount: number) => {
    const p = m.parts[id];
    if (p.installed) p.cond = clamp100(p.cond - amount);
  };
  const dt = c.dt;
  if (c.engineOn) {
    wear('airFilter', WEAR.airFilter * (c.dusty ? WEAR.dustMult : 1) * dt);
    wear('fuelFilter', WEAR.fuelFilter * dt);
    wear('oil', WEAR.oil * (1 + Math.max(0, c.coolantTemp - 95) / 15) * dt);
    wear('belt', WEAR.belt * (c.rpmNorm > 0.95 ? 5 : 1) * dt);
    wear('injectors', WEAR.injectors * dt);
    wear('alternator', WEAR.alternator * dt);
    wear('radiator', (WEAR.radiator + (c.coolantTemp > 108 ? WEAR.radiatorHot : 0)) * dt);
  }
  wear('battery', (WEAR.battery * (c.engineOn ? 1 : 0.25) + (c.charge < 8 ? WEAR.deepDischarge : 0)) * dt);
  if (m.parts.clutch.installed) m.parts.clutch.cond = clamp100(100 * (1 - c.clutchWear));

  if (m.parts.belt.installed && m.parts.belt.cond <= 0) {
    m.parts.belt.installed = false;
    msgs.push('La courroie d’alternateur a cassé !');
  }
  for (const id of PART_IDS) {
    const p = m.parts[id];
    if (!p.installed) continue;
    const level = p.cond < WARN.critical ? 2 : p.cond < WARN.low ? 1 : 0;
    if (level > p.warn) {
      msgs.push(level === 2 ? `${PARTS[id].lowText} : état critique (${Math.round(p.cond)} %).` : `${PARTS[id].lowText} (${Math.round(p.cond)} %).`);
    }
    p.warn = level;
  }
  return msgs;
}

/** Un démarrage use le démarreur (plus à froid). */
export function startedEvent(m: Maintenance, cold: boolean): void {
  const p = m.parts.starter;
  if (p.installed) p.cond = clamp100(p.cond - WEAR.perStart * (cold ? 1.5 : 1));
}

export interface WorkCtx {
  engineOn: boolean;
  coolantTemp: number;
}

export interface WorkResult {
  ok: boolean;
  message: string;
  /** à appliquer à la chaîne cinématique après un montage */
  batteryCharge?: number;
  clutchWear?: number;
}

/** Démonte une pièce : elle va dans la poche, sauf si elle est irrécupérable (< 5 %). */
export function removePart(m: Maintenance, id: PartId, ctx: WorkCtx, battery = 0): WorkResult {
  const p = m.parts[id];
  const label = PARTS[id].label;
  if (!p.installed) return { ok: false, message: `${label} : déjà démonté.` };
  if (ctx.engineOn) return { ok: false, message: 'Coupe le moteur avant de démonter quoi que ce soit.' };
  if ((id === 'radiator' || id === 'oil') && ctx.coolantTemp > 70) {
    return { ok: false, message: 'Le moteur est encore brûlant : laisse-le refroidir.' };
  }
  p.installed = false;
  p.warn = 0;
  if (p.cond < 5) return { ok: true, message: `${label} démonté : bon pour la ferraille, jeté.` };
  const item: SpareItem = { cond: p.cond };
  if (id === 'battery') item.charge = battery;
  m.stock[id].push(item);
  return { ok: true, message: `${label} démonté (état ${Math.round(p.cond)} %), rangé en poche.` };
}

/** Monte le meilleur exemplaire de la poche. */
export function installPart(m: Maintenance, id: PartId, ctx: WorkCtx): WorkResult {
  const p = m.parts[id];
  const label = PARTS[id].label;
  if (p.installed) return { ok: false, message: `${label} : déjà monté.` };
  if (ctx.engineOn) return { ok: false, message: 'Coupe le moteur avant de monter quoi que ce soit.' };
  const list = m.stock[id];
  if (list.length === 0) return { ok: false, message: `Pas de ${label.toLowerCase()} en poche : achète-en une au garage.` };
  let best = 0;
  list.forEach((it, i) => {
    if (it.cond > list[best].cond) best = i;
  });
  const item = list.splice(best, 1)[0];
  p.installed = true;
  p.cond = item.cond;
  p.warn = item.cond < WARN.critical ? 2 : item.cond < WARN.low ? 1 : 0;
  const res: WorkResult = { ok: true, message: `${label} monté (état ${Math.round(item.cond)} %).` };
  if (id === 'battery') res.batteryCharge = item.charge ?? 100;
  if (id === 'clutch') res.clutchWear = 1 - item.cond / 100;
  return res;
}

/** Achat d'une pièce neuve au garage : elle arrive en poche, à 100 %. */
export function buyPart(m: Maintenance, id: PartId, money: number): { money: number; message: string } {
  const spec = PARTS[id];
  if (money < spec.price) {
    return { money, message: `Pas assez d’argent : ${spec.label.toLowerCase()} coûte ${spec.price.toLocaleString('fr-FR')} Ar.` };
  }
  m.stock[id].push(id === 'battery' ? { cond: 100, charge: 100 } : { cond: 100 });
  return { money: money - spec.price, message: `${spec.label} acheté (${m.stock[id].length} en poche).` };
}

/** Recharge de la batterie au garage. */
export const RECHARGE_PRICE = 4000;

/** Alertes permanentes pour le HUD : pièces usées ou absentes. */
export function warningsOf(m: Maintenance): string[] {
  const out: string[] = [];
  for (const id of PART_IDS) {
    const p = m.parts[id];
    if (!p.installed) out.push(PARTS[id].missingText);
    else if (p.cond < WARN.low) out.push(PARTS[id].lowText);
  }
  return out;
}

export interface PartRow {
  id: PartId;
  label: string;
  cond: number;
  installed: boolean;
  spares: number;
}

/** Lignes de la liste de pièces du HUD. */
export function partRows(m: Maintenance): PartRow[] {
  return PART_IDS.map((id) => ({
    id,
    label: PARTS[id].label,
    cond: Math.round(m.parts[id].cond),
    installed: m.parts[id].installed,
    spares: m.stock[id].length
  }));
}
