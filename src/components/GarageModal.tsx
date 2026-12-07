import React, { useState } from 'react';
import { Bus, Check, HandCoins, Map, Paintbrush, Wrench } from 'lucide-react';
import {
  TAXIBE_LINES,
  TAXIBE_VEHICLES,
  TaxibeLine,
  TaxibeVehicleSpec
} from '../data/madagascarData';
import {
  INTEREST,
  LOAN,
  LOAN_LIMIT,
  MAX_LEVEL,
  PAINT_PRICE,
  PARTS,
  SEIZURE_DEBT,
  Save,
  borrow,
  buyPart,
  canBorrow,
  levelOf,
  partPrice,
  pay,
  repaint,
  repairPrice,
  repay,
  tune
} from '../engine/wallet';
import { soundEngine } from '../utils/soundEffects';

interface GarageModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedLine: TaxibeLine;
  /** Absent à plusieurs : c'est l'hôte qui choisit la ligne, avant le départ */
  onSelectLine?: (line: TaxibeLine) => void;
  selectedVehicle: TaxibeVehicleSpec;
  onSelectVehicle: (vehicle: TaxibeVehicleSpec) => void;
  save: Save;
  onSave: (save: Save) => void;
  suspensionHealth: number;
  onRepair: () => void;
}

const TABS = [
  { id: 'bus', label: 'Taxibe', icon: Bus },
  { id: 'workshop', label: 'Atelier', icon: Wrench },
  { id: 'paint', label: 'Peinture', icon: Paintbrush },
  { id: 'debt', label: 'Dette', icon: HandCoins },
  { id: 'line', label: 'Ligne', icon: Map }
] as const;

/** Uniquement des valeurs que lit la physique ; `full` = barre pleine */
const STATS = [
  { key: 'maxSpeedKmh', label: 'Vitesse', full: 110, unit: ' km/h' },
  { key: 'acceleration', label: 'Reprise', full: 1.55 },
  { key: 'handling', label: 'Tenue de route', full: 1.4 },
  { key: 'suspension', label: 'Amortisseurs', full: 1.75 },
  { key: 'capacity', label: 'Capacité', full: 24, unit: ' places' }
] as const;

const PAINTS = [
  ['#1D7EC2', 'Manga'],
  ['#2E8B57', 'Maitso'],
  ['#F4A236', 'Mavo'],
  ['#C2412D', 'Mena'],
  ['#8A63C9', 'Jakarandà'],
  ['#D6457F', 'Mavokely'],
  ['#0F9D94', 'Ranomasina'],
  ['#2B2B30', 'Mainty']
];

const ar = (n: number) => `${n.toLocaleString('fr-FR')} Ar`;

export const GarageModal: React.FC<GarageModalProps> = ({
  isOpen,
  onClose,
  selectedLine,
  onSelectLine,
  selectedVehicle,
  onSelectVehicle,
  save,
  onSave,
  suspensionHealth,
  onRepair
}) => {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('bus');
  if (!isOpen) return null;

  const tuned = tune(selectedVehicle, save);
  const repairCost = repairPrice(suspensionHealth);
  const buy = (next: Save) => {
    if (next === save) return;
    soundEngine.playAriaryCollect();
    onSave(next);
  };
  const priceTag = (price: number, label: string, onClick: () => void, enabled = save.ariary >= price) => (
    <button
      onClick={onClick}
      disabled={!enabled}
      className="shrink-0 rounded-xl bg-[#E05A2B] px-3 py-2 text-xs font-bold text-white transition enabled:cursor-pointer enabled:hover:bg-[#c94a1e] disabled:bg-white/10 disabled:text-[#D6C7B8]/70"
    >
      {label} · {ar(price)}
    </button>
  );

  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-end justify-end sm:items-stretch">
      <aside
        role="dialog"
        aria-label="Garage"
        className="pointer-events-auto flex max-h-[62vh] w-full flex-col overflow-hidden rounded-2xl hud-glass-warm text-[#FAF6F0] sm:m-4 sm:max-h-none sm:w-[430px]"
      >
        <div className="h-1.5 w-full shrink-0 guardakor-stripe" />
        <header className="flex items-center justify-between gap-3 px-5 py-4 compact:py-2">
          <div>
            <h2 className="text-xl font-extrabold text-white">Garazy</h2>
            <div className="font-mono-num text-sm font-bold text-[#F4A236]">{ar(save.ariary)} en caisse</div>
            {save.debt > 0 && <div className="font-mono-num text-sm font-bold text-[#FCA5A5]">{ar(save.debt)} de dette</div>}
          </div>
          <button
            onClick={onClose}
            className="cursor-pointer rounded-xl bg-[#2E8B57] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#34A853]"
          >
            Rouler
          </button>
        </header>

        <nav className="grid shrink-0 auto-cols-fr grid-flow-col gap-1 border-y border-white/10 px-3 py-2">
          {TABS.filter((t) => t.id !== 'line' || onSelectLine).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              aria-pressed={tab === id}
              className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-semibold transition ${
                tab === id ? 'bg-white/12 text-white' : 'text-[#D6C7B8] hover:bg-white/5'
              }`}
            >
              <Icon className={`h-4 w-4 ${tab === id ? 'text-[#F4A236]' : ''}`} />
              {label}
            </button>
          ))}
        </nav>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {tab === 'bus' &&
            TAXIBE_VEHICLES.map((v) => {
              const active = v.id === selectedVehicle.id;
              return (
                <button
                  key={v.id}
                  onClick={() => onSelectVehicle(v)}
                  aria-pressed={active}
                  className={`block w-full cursor-pointer overflow-hidden rounded-2xl border text-left transition ${
                    active ? 'border-[#F4A236] bg-white/10' : 'border-white/10 bg-black/20 hover:bg-white/5'
                  }`}
                >
                  <div
                    className="h-2"
                    style={{ background: `linear-gradient(${v.bodyHex} 45%, ${tune(v, save).stripeHex} 45%)` }}
                  />
                  <div className="p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-bold text-white">{v.name}</h3>
                      {active && <Check className="h-4 w-4 shrink-0 text-[#F4A236]" />}
                    </div>
                    <div className="text-xs text-[#F4A236]">« {v.nickname} »</div>
                    {active && <p className="mt-2 text-xs leading-relaxed text-[#D6C7B8]">{v.description}</p>}
                  </div>
                </button>
              );
            })}

          {tab === 'workshop' && (
            <>
              <section className="rounded-2xl border border-white/10 bg-black/20 p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Réparation</h3>
                    <div className="mt-0.5 text-xs text-[#D6C7B8]">Amortisseurs à {suspensionHealth} %</div>
                  </div>
                  {repairCost > 0 ? (
                    priceTag(repairCost, 'Réparer', () => {
                      buy(pay(save, repairCost));
                      onRepair();
                    })
                  ) : (
                    <span className="text-xs font-bold text-[#34A853]">En parfait état</span>
                  )}
                </div>
              </section>
              {PARTS.map((part) => {
                const level = levelOf(save, selectedVehicle.id, part);
                return (
                  <section key={part.id} className="rounded-2xl border border-white/10 bg-black/20 p-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-white">{part.label}</h3>
                        <div className="mt-1.5 flex gap-1" aria-label={`Niveau ${level} sur ${MAX_LEVEL}`}>
                          {Array.from({ length: MAX_LEVEL }, (_, i) => (
                            <span key={i} className={`h-1.5 w-7 rounded-full ${i < level ? 'bg-[#34A853]' : 'bg-white/15'}`} />
                          ))}
                        </div>
                      </div>
                      {level < MAX_LEVEL ? (
                        priceTag(partPrice(part, level), 'Monter', () => buy(buyPart(save, selectedVehicle.id, part)))
                      ) : (
                        <span className="text-xs font-bold text-[#34A853]">Au maximum</span>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-[#D6C7B8]">{part.effect}</p>
                  </section>
                );
              })}
            </>
          )}

          {tab === 'paint' && (
            <>
              <p className="text-xs text-[#D6C7B8]">
                Couleur du bandeau et de la galerie : {ar(PAINT_PRICE)} la peinture.
              </p>
              <div className="grid grid-cols-2 gap-2">
                {PAINTS.map(([hex, name]) => {
                  const active = hex === tuned.stripeHex;
                  return (
                    <button
                      key={hex}
                      onClick={() => buy(repaint(save, selectedVehicle.id, hex))}
                      disabled={active || save.ariary < PAINT_PRICE}
                      className={`flex items-center gap-3 rounded-2xl border p-2.5 text-left text-sm font-semibold transition enabled:cursor-pointer enabled:hover:bg-white/10 ${
                        active ? 'border-[#F4A236] bg-white/10' : 'border-white/10 bg-black/20 disabled:opacity-50'
                      }`}
                    >
                      <span className="h-9 w-9 shrink-0 rounded-xl border border-white/25" style={{ backgroundColor: hex }} />
                      {name}
                      {active && <Check className="ml-auto h-4 w-4 text-[#F4A236]" />}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {tab === 'debt' && (
            <>
              <p className="text-xs leading-relaxed text-[#D6C7B8]">
                Ce que la caisse ne peut pas payer (hôpital, accident, amende, gasoil) devient une dette. La moitié de chaque
                recette la rembourse. Elle grossit de {INTEREST * 100} % à chaque terminus. Au-dessus de {ar(SEIZURE_DEBT)},
                toute la recette est saisie.
              </p>
              <section className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/20 p-3.5">
                <div>
                  <h3 className="text-sm font-bold text-white">Dette</h3>
                  <div className={`mt-0.5 font-mono-num text-xs font-bold ${save.debt > 0 ? 'text-[#FCA5A5]' : 'text-[#34A853]'}`}>
                    {save.debt > 0 ? ar(save.debt) : 'Aucune'}
                  </div>
                </div>
                {save.debt > 0 && save.ariary > 0 && priceTag(Math.min(save.ariary, save.debt), 'Rembourser', () => buy(repay(save, save.debt)))}
              </section>
              <section className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/20 p-3.5">
                <div>
                  <h3 className="text-sm font-bold text-white">Emprunt</h3>
                  <div className="mt-0.5 text-xs text-[#D6C7B8]">Possible jusqu’à {ar(LOAN_LIMIT)} de dette</div>
                </div>
                {priceTag(LOAN, 'Emprunter', () => buy(borrow(save)), canBorrow(save))}
              </section>
            </>
          )}

          {tab === 'line' && onSelectLine && (
            <>
              <p className="text-xs text-[#D6C7B8]">Changer de ligne commence un nouveau trajet. La caisse est gardée.</p>
              {TAXIBE_LINES.map((l) => {
                const active = l.id === selectedLine.id;
                return (
                  <button
                    key={l.id}
                    onClick={() => onSelectLine(l)}
                    aria-pressed={active}
                    className={`block w-full cursor-pointer rounded-2xl border p-3.5 text-left transition ${
                      active ? 'border-[#F4A236] bg-white/10' : 'border-white/10 bg-black/20 hover:bg-white/5'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="rounded px-2 py-0.5 text-xs font-bold text-white" style={{ backgroundColor: l.bannerHex }}>
                        LIGNE {l.number}
                      </span>
                      <span className="text-xs text-[#D6C7B8]">{ar(l.fareAriary)} le trajet</span>
                    </div>
                    <h3 className="mt-2 text-sm font-bold text-white">{l.name}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#D6C7B8]">{l.description}</p>
                  </button>
                );
              })}
            </>
          )}
        </div>

        {tab !== 'line' && (
          <footer className="shrink-0 space-y-2 border-t border-white/10 px-5 py-4 compact:hidden">
            {STATS.map((s) => {
              const base = selectedVehicle[s.key];
              const now = tuned[s.key];
              return (
                <div key={s.key} className="flex items-center gap-3 text-xs">
                  <span className="w-28 shrink-0 text-[#D6C7B8]">{s.label}</span>
                  <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-black/50">
                    <div className="absolute inset-y-0 left-0 bg-[#34A853]" style={{ width: `${(now / s.full) * 100}%` }} />
                    <div className="absolute inset-y-0 left-0 bg-[#F4A236]" style={{ width: `${(base / s.full) * 100}%` }} />
                  </div>
                  <span className="w-20 shrink-0 text-right font-mono-num font-bold text-white">
                    {'unit' in s ? `${Math.round(now)}${s.unit}` : `${Math.round(now * 100)} %`}
                  </span>
                </div>
              );
            })}
          </footer>
        )}
      </aside>
    </div>
  );
};
