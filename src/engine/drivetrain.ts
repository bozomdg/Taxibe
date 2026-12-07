import type { TaxibeVehicleSpec } from '../data/madagascarData';

/** Moteur, boîte et freins, communs au mode ligne et à la carte réelle. */

type Engine = Pick<TaxibeVehicleSpec, 'acceleration'>;

/** Boîte du Sprinter : 1re courte et forte pour les côtes de Tana */
export const GEAR_RATIOS = [0, 5.05, 2.6, 1.52, 1, 0.78];
export const REVERSE_RATIO = 4.76;
export const IDLE_RPM = 780;
export const REDLINE_RPM = 4200;
/** Freinage à fond sur bitume sec (m/s²) */
export const BRAKE_DECEL = 7.4;
const FINAL_DRIVE = 4.15;
const ENGINE_TORQUE = 280;
const SHIFT_UP_RPM = 3100;
const SHIFT_DOWN_RPM = 1350;

export const engineRpm = (v: number, ratio: number, wheelRadius: number): number =>
  (Math.abs(v) / (2 * Math.PI * wheelRadius)) * 60 * ratio * FINAL_DRIVE;

/** Plein couple dès le bas (en 1re, l'embrayage patine), puis le diesel s'essouffle et coupe au régime maxi */
const torqueCurve = (rpm: number): number =>
  rpm <= 2900 ? 1.06 : rpm <= REDLINE_RPM ? 1.06 - ((rpm - 2900) / 1400) * 0.55 : 0;

/**
 * Force à la roue (N) : couple × rapport, plafonnée par l'adhérence du train arrière.
 * `load` = poids × adhérence du sol (N).
 */
export const wheelForce = (vehicle: Engine, ratio: number, v: number, wheelRadius: number, load: number): number =>
  Math.min(
    0.45 * load,
    (ENGINE_TORQUE * vehicle.acceleration * torqueCurve(engineRpm(v, ratio, wheelRadius)) * ratio * FINAL_DRIVE) /
      wheelRadius
  );

/** Rapport engagé (-1 = R, 0 = point mort) ; `manual` : passé à la main, depuis la manette */
export interface Gearbox {
  gearIndex: number;
  manual: boolean;
}

/** Passe un rapport à la main, sauf s'il emballerait le moteur. Rétrograder sous la 1re rend la boîte automatique. */
export function shiftGear(box: Gearbox, step: 1 | -1, v: number, wheelRadius: number): void {
  const gear = box.gearIndex + step;
  if (box.gearIndex < 0 || gear > 5) return;
  if (gear < 1) box.manual = false;
  else if (engineRpm(v, GEAR_RATIOS[gear], wheelRadius) <= REDLINE_RPM) {
    box.manual = true;
    box.gearIndex = gear;
  }
}

/**
 * Boîte auto : ne monte un rapport que s'il tient la côte, rétrograde dès qu'il peine.
 * À la main, elle garde celui du conducteur et rétrograde seulement avant de caler.
 * `resist` = pente + roulement + air (N).
 */
export function nextGear(
  gear: number,
  vehicle: Engine,
  v: number,
  wheelRadius: number,
  load: number,
  resist: number,
  manual = false
): number {
  const rpm = (g: number) => engineRpm(v, GEAR_RATIOS[g], wheelRadius);
  if (manual) return gear > 1 && rpm(gear) < IDLE_RPM * 0.7 ? gear - 1 : gear;
  const holds = (g: number) => wheelForce(vehicle, GEAR_RATIOS[g], v, wheelRadius, load) > resist;
  if (gear < 5 && rpm(gear) > SHIFT_UP_RPM && holds(gear + 1)) return gear + 1;
  if (gear > 1 && (rpm(gear) < SHIFT_DOWN_RPM || (!holds(gear) && rpm(gear - 1) < SHIFT_UP_RPM))) return gear - 1;
  return gear;
}
